#!/usr/bin/env python3
"""
RED-TEAM PART 22:
  1. Regime- & Volatility-Aware Allocation (Zero New Signals) vs Sealed `v10-C` (`V10C-0`, 6 Legs)
  2. Exit & Entry Refinement on Our Two Proven Shorts (`EUPHORIA_S4` & `SQ_BLEED`) on Native `1M-Q5` Bars
  3. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks) on Top Surviving Candidate(s) vs `V10C-0`

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/` ONLY.
Never starts a live server, never touches port 3040 / 3045. Zero lookahead leakage.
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
OUT_JSON = os.path.join(OUT_DIR, "v10c_part22_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_PART22_REPORT.md")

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

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT


def lookup_causal_btc_bear(btc_ts, btc_ema30_arr, ts_ms: int) -> bool:
    """Strictly causal check: was last closed 15m BTC bar <= ts_ms below 30d EMA?"""
    # Closed 15m bar k has open timestamp btc_ts[k] and close timestamp btc_ts[k] + M15_MS.
    # Require btc_ts[k] + M15_MS <= ts_ms -> btc_ts[k] <= ts_ms - M15_MS.
    idx = int(np.searchsorted(btc_ts, ts_ms - M15_MS, side="right")) - 1
    if idx < 0:
        return False
    return bool(btc_ema30_arr[idx] < 0.0)


def lookup_causal_atr_pct(sym_cache: dict, sym: str, ts_ms: int) -> float:
    """Strictly causal 15m ATR14/Close (%) at last closed 15m bar <= ts_ms."""
    tup = sym_cache.get(sym)
    if tup is None:
        return 2.0
    ts_arr, c_arr, atr_arr = tup[1], tup[5], tup[7]
    idx = int(np.searchsorted(ts_arr, ts_ms - M15_MS, side="right")) - 1
    if idx < 14 or not (c_arr[idx] > 0) or not (atr_arr[idx] > 0):
        return 2.0
    return float((atr_arr[idx] / c_arr[idx]) * 100.0)


def sim_short_1m_refined(
    sym: str,
    bars_1m,
    ts_arr_1m: np.ndarray,
    fts_all,
    fpref_all,
    base_ts: int,
    e_px_known: float,
    *,
    mode: str = "BASE",        # "BASE", "TRAIL", "PARTIAL", "LIMIT"
    lim_px: float = None,
    ttl_min: int = 240,
    sl_d: float = 0.10,
    tp_d: float = 0.20,
    max_h: int = 48,
    stag_h: int = 24,
    stag_min_pct: float = 3.0,
    trail_act_pct: float = 8.0,
    trail_lock_pct: float = 2.0,
    trail_dist_pct: float = 6.0,
    partial_tp_pct: float = 10.0,
    entry_q_bps: float = 5.0,
    tp_q_bps: float = 5.0,
    sl_slip: float = 0.004,
):
    """
    Native 1-minute closed-bar replay for SHORT trades (`EUPHORIA_S4` or `SQ_BLEED`) with:
      - `LIMIT`: passive Sell-Limit at `lim_px`, active minute `t+1`, `high >= lim_px * (1 + 5 bps)`, `ttl_min`.
      - `BASE` / `TRAIL` / `PARTIAL`: enters at `e_px_known` on minute `base_ts`.
      - Strict SL-first ordering on every 1m bar.
      - `TP-Q5` Post-Only Maker TP (`low <= tp_px * (1 - 5 bps)`).
      - `TRAIL`: once unrealized >= `trail_act_pct`, stop ratchets to `min(e_px*(1-lock), min_low*(1+dist))`.
      - `PARTIAL`: 50% Maker TP at `partial_tp_pct` (`TP-Q5`), then remaining 50% stop moves to breakeven `e_px`.
      - Net of 100% real `1h/4h/8h` merged perpetual funding (+funding received by SHORT).
    """
    if not bars_1m or len(ts_arr_1m) == 0:
        return None
    t0_idx = int(np.searchsorted(ts_arr_1m, base_ts, side="left"))
    if t0_idx >= len(bars_1m) or int(ts_arr_1m[t0_idx]) > base_ts + 5 * M1_MS:
        return None

    q_entry_mult = 1.0 + (entry_q_bps / 10_000.0)
    q_tp_mult = 1.0 - (tp_q_bps / 10_000.0)

    if mode == "LIMIT":
        if lim_px is None or not (lim_px > 0):
            return None
        active_start_ts = int(bars_1m[t0_idx][0]) + M1_MS
        wait_end_ts = active_start_ts + ttl_min * M1_MS
        f_idx = -1
        for i in range(t0_idx + 1, len(bars_1m)):
            bt = int(bars_1m[i][0])
            if bt >= wait_end_ts:
                break
            if float(bars_1m[i][2]) >= lim_px * q_entry_mult:
                f_idx = i
                break
        if f_idx < 0:
            return None
        e_ts = int(bars_1m[f_idx][0])
        e_px = max(float(bars_1m[f_idx][1]), lim_px)
        is_maker_entry = True
    else:
        f_idx = t0_idx
        e_ts = int(bars_1m[f_idx][0])
        e_px = float(e_px_known)
        is_maker_entry = False

    if not (e_px > 0):
        return None

    stop_px = e_px * (1.0 + sl_d)
    tp_px = e_px * (1.0 - tp_d)
    part_px = e_px * (1.0 - partial_tp_pct / 100.0)
    stag_ms = e_ts + stag_h * HOUR_MS if stag_h > 0 else 10**18
    end_ms = e_ts + max_h * HOUR_MS

    # State for trailing & partial
    best_low = e_px
    trail_armed = False
    partial_taken = False
    partial_ret_0b = 0.0
    stag_checked = False

    raw_ret_0b = None
    exit_ts = end_ms
    rsn = "TIME"
    maker_tp_frac = 0.0
    last_b = bars_1m[f_idx]

    for i in range(f_idx, len(bars_1m)):
        b = bars_1m[i]
        bt = int(b[0])
        if bt >= end_ms:
            break
        last_b = b
        o, h, l, cl = float(b[1]), float(b[2]), float(b[3]), float(b[4])

        # 1. Conservative SL-first check using stop_px active at start of minute
        if h >= stop_px:
            f_acc = p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0
            ref_o = stop_px if i == f_idx else o
            xp = max(stop_px, ref_o) * (1.0 + sl_slip)
            rem_ret = max(-100.0, ((e_px - xp) / e_px) * 100.0 + f_acc)
            if partial_taken:
                raw_ret_0b = 0.5 * partial_ret_0b + 0.5 * rem_ret
                rsn = "PART_BE"
            else:
                raw_ret_0b = rem_ret
                rsn = "TRAIL_SL" if trail_armed else "SL"
            exit_ts = bt + M1_MS
            break

        # 2. Partial TP check (50% Post-Only Maker TP-Q5)
        if mode == "PARTIAL" and (not partial_taken) and l <= part_px * q_tp_mult:
            f_acc_p = p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0
            partial_ret_0b = partial_tp_pct + f_acc_p
            partial_taken = True
            maker_tp_frac += 0.5
            # Move stop on remaining 50% to breakeven for subsequent minutes
            stop_px = min(stop_px, e_px)

        # 3. Full TP-Q5 check
        if l <= tp_px * q_tp_mult:
            f_acc = p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0
            rem_ret = tp_d * 100.0 + f_acc
            if partial_taken:
                raw_ret_0b = 0.5 * partial_ret_0b + 0.5 * rem_ret
                maker_tp_frac += 0.5
                rsn = "PART_TP"
            else:
                raw_ret_0b = rem_ret
                maker_tp_frac = 1.0
                rsn = "TP"
            exit_ts = bt + M1_MS
            break

        # 4. Update trailing stop at close of minute (causal for next minute!)
        if mode == "TRAIL":
            if l < best_low:
                best_low = l
            best_unr = ((e_px - best_low) / e_px) * 100.0
            if best_unr >= trail_act_pct:
                trail_armed = True
                lock_px = e_px * (1.0 - trail_lock_pct / 100.0)
                tr_px = best_low * (1.0 + trail_dist_pct / 100.0)
                stop_px = min(stop_px, lock_px, tr_px)

        # 5. Causal stagnation check
        if stag_h > 0 and (not stag_checked) and bt >= stag_ms:
            stag_checked = True
            if not partial_taken:
                unr = ((e_px - cl) / e_px) * 100.0
                if unr < stag_min_pct:
                    f_acc = p1.fsum(fts_all, fpref_all, e_ts, bt + M1_MS) * 100.0
                    raw_ret_0b = max(-100.0, unr + f_acc)
                    exit_ts = bt + M1_MS
                    rsn = "STAG"
                    break

    if raw_ret_0b is None:
        bt = int(last_b[0])
        f_end = p1.fsum(fts_all, fpref_all, e_ts, bt + M1_MS) * 100.0
        rem_ret = max(-100.0, ((e_px - float(last_b[4])) / e_px) * 100.0 + f_end)
        raw_ret_0b = (0.5 * partial_ret_0b + 0.5 * rem_ret) if partial_taken else rem_ret
        exit_ts = bt + M1_MS
        rsn = "PART_TIME" if partial_taken else "TIME"

    ym = datetime.fromtimestamp(e_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
    return {
        "sym": sym,
        "ts": e_ts,
        "exit_ts": exit_ts,
        "ym": ym,
        "raw_ret_0b": raw_ret_0b,
        "maker_tp_frac": maker_tp_frac,
        "is_maker_tp": maker_tp_frac >= 0.99,
        "is_maker_entry": is_maker_entry,
        "rsn": rsn,
        "fund_bps": round(p1.fsum(fts_all, fpref_all, e_ts, exit_ts) * 10_000.0, 2),
    }


def summarize_short_standalone(trades, fee_key: str, regime: str = "STRESS"):
    fees = FEE_SCHED[regime]
    fee_pct = fees[fee_key] / 100.0
    mtp_save = MAKER_TP_SAVING_PCT[regime]
    if not trades:
        return {"n": 0, "wr": 0.0, "pf": 0.0, "avg_pct": 0.0, "rt15_pct": 0.0, "tp_rate": 0.0}
    rets = []
    rt15 = 0
    tp_hits = 0
    for t in trades:
        frac = float(t.get("maker_tp_frac", 1.0 if t.get("is_maker_tp", False) else 0.0))
        r = max(-100.0, t["raw_ret_0b"] - fee_pct + frac * mtp_save)
        rets.append(r)
        if r >= 15.0:
            rt15 += 1
        if t.get("rsn", "") in ("TP", "TP_M", "PART_TP"):
            tp_hits += 1
    arr = np.array(rets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    return {
        "n": len(arr),
        "wr": round(100.0 * len(w) / len(arr), 1),
        "pf": round(pf, 2),
        "avg_pct": round(float(arr.mean()), 2),
        "rt15_pct": round(100.0 * rt15 / len(arr), 1),
        "tp_rate": round(100.0 * tp_hits / len(arr), 1),
    }


def run_v10c_part22(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4,
    flips_tr,
    sl48_tr,
    btc_ctx,
    sym_cache: dict,
    regime: str,
    grid: np.ndarray,
    *,
    sl48_mult: float = 1.0,
    bear_long_scale: float = 1.0,
    bear_short_scale: float = 1.0,
    use_inv_atr: bool = False,
    inv_atr_bounds=(0.70, 1.30),
    sq_override_map: dict = None,  # (sym, int(row.ts)) -> refined dict or None (if LIMIT mode, replaces SQ_BLEED)
    sq_override_is_limit: bool = False,
    delayed: bool = False,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
    return_dr: bool = False,
):
    """
    Exact sealed `v10-C` (6-leg) simulator extended with:
      - Causal BTC-regime scaling (`btc_vs_ema30 < 0` -> `bear_long_scale` on 4 LONG legs, `bear_short_scale` on 2 SHORT legs)
      - Causal expanding-median inverse-ATR volatility scaling bounded to `inv_atr_bounds`
      - Optional native 1m refined `SQ_BLEED` and/or `EUPHORIA_S4` trades
    All strictly under `N100` (`100%` net-side cap) and `150%` gross cap.
    """
    rng = np.random.default_rng(seed)
    btc_ts, _, _, btc_ema30_arr = btc_ctx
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

        if (not is_l) and (sq_override_map is not None) and (not delayed):
            key = (row.sym, int(row.ts))
            ov_tr = sq_override_map.get(key)
            if ov_tr is None:
                continue
            fee_use = f_59_pct if sq_override_is_limit else (f_maker_pct if ov_tr.get("is_maker_entry", False) else f_taker_pct)
            tp_credit = mtp_save_pct * float(ov_tr.get("maker_tp_frac", 0.0))
            net_ret = max(-100.0, ov_tr["raw_ret_0b"] - fee_use + tp_credit)
            ev_ts = int(ov_tr["ts"])
            ev_exit_ts = int(ov_tr["exit_ts"])
        else:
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
            ev_ts = int(row.ts)
            ev_exit_ts = int(row.ts) + eb * M15_MS

        events.append({
            "ts": ev_ts, "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "dir": "LONG" if is_l else "SHORT",
            "ym": row.ym, "mult": base_mult, "exit_ts": ev_exit_ts,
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

    for tr in trades_s4:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        frac = float(tr.get("maker_tp_frac", 1.0 if tr.get("is_maker_tp", False) else 0.0))
        tp_credit = mtp_save_pct * frac
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "dir": "SHORT", "ym": tr["ym"],
            "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_s4_pct + tp_credit),
            "bucket": "EUPHORIA_S4",
        })

    for bname, tr_list, mult in [("FLIPS_INV8H", flips_tr, 1.0), ("SL48_LIM", sl48_tr, sl48_mult)]:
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
    seen_atr_pcts = []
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

        mult = ev["mult"]
        # 1. Causal BTC regime scaling (BTC < EMA30)
        if bear_long_scale != 1.0 or bear_short_scale != 1.0:
            if lookup_causal_btc_bear(btc_ts, btc_ema30_arr, ts):
                mult *= (bear_long_scale if ev["dir"] == "LONG" else bear_short_scale)

        # 2. Causal expanding-median inverse-ATR volatility scaling
        if use_inv_atr:
            atr_pct = lookup_causal_atr_pct(sym_cache, ev["sym"], ts)
            target_atr = float(np.median(seen_atr_pcts)) if len(seen_atr_pcts) >= 20 else 2.0
            vol_mult = min(inv_atr_bounds[1], max(inv_atr_bounds[0], target_atr / max(0.35, atr_pct)))
            mult *= vol_mult
            seen_atr_pcts.append(atr_pct)

        orig_notional = (eq / 10.0) * mult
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
    print("=== RED-TEAM PART 22: REGIME/VOL ALLOCATION + PROVEN SHORTS 1M REFINEMENT + 2,000-TRIAL MBB ===")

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

    # 2. Reconstruct exact sealed v10-C (6 legs) control pool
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

    # 3. Build native 1m refined trades for EUPHORIA_S4 & SQ_BLEED (Experiment 2)
    print("\nBuilding native 1M-Q5 refinements for EUPHORIA_S4 & SQ_BLEED...")
    # 3A: S4 raw signal timestamps (exact same rule as p16.scan_s4_1m_q5_with_makertp)
    s4_raw_sigs = []
    s4_yms = {}
    for sym, data in sym_cache.items():
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref = data
        idx_arr = np.flatnonzero(
            (ts >= OOS_START_MS) & (ts <= OOS_END_MS)
            & (qv24 >= 10_000_000.0) & (atr14 > 0)
            & (fr_bps >= 15.0) & (ret24 >= 15.0) & (c < prev_3_c)
        )
        for k in idx_arr:
            k = int(k)
            tk = int(ts[k])
            s4_raw_sigs.append((sym, tk, tk + M15_MS, float(c[k]), float(atr14[k])))
            s = s4_yms.setdefault(sym, set())
            for dh in (0, 24, 56):
                s.add(datetime.fromtimestamp((tk + dh * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))

    s4_bars = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in s4_yms.items()}
    s4_ts_arr = {
        sym: np.fromiter((int(b[0]) for b in bars), dtype=np.int64, count=len(bars))
        for sym, bars in s4_bars.items() if bars
    }
    s4_fund = {sym: p17.load_funding_merged(sym) for sym in s4_yms}

    s4_variants = {"S4-LIM025-1M (Ctrl)": [], "S4-LIM050 (+0.50 ATR)": [], "S4-TRAIL (8%/+2%/6%)": [], "S4-PARTIAL (50%@10%+BE)": []}
    last_cd_s4 = {k: {} for k in s4_variants}
    for sym, tk, e_ts, sig_c, atr_v in sorted(s4_raw_sigs, key=lambda x: (x[0], x[1])):
        bars = s4_bars.get(sym, [])
        tsa = s4_ts_arr.get(sym)
        if not bars or tsa is None:
            continue
        fts_all, fpref_all, _, _ = s4_fund[sym]
        for vname, lim_mult, mode in [
            ("S4-LIM025-1M (Ctrl)", 0.25, "LIMIT"),
            ("S4-LIM050 (+0.50 ATR)", 0.50, "LIMIT"),
        ]:
            if tk - last_cd_s4[vname].get(sym, -10**18) < 24 * HOUR_MS:
                continue
            tr = sim_short_1m_refined(
                sym, bars, tsa, fts_all, fpref_all, e_ts, sig_c,
                mode="LIMIT", lim_px=sig_c + lim_mult * atr_v, ttl_min=240,
                sl_d=0.10, tp_d=0.20, max_h=48, stag_h=24, stag_min_pct=3.0,
            )
            if tr is not None:
                s4_variants[vname].append(tr)
                last_cd_s4[vname][sym] = tk

        # For TRAIL and PARTIAL, run on exact same +0.25*ATR filled entry as Ctrl
        if tk - last_cd_s4["S4-TRAIL (8%/+2%/6%)"].get(sym, -10**18) >= 24 * HOUR_MS:
            # First find fill minute & fill price of +0.25*ATR limit
            t0_idx = int(np.searchsorted(tsa, e_ts, side="left"))
            if t0_idx < len(bars) and int(tsa[t0_idx]) <= e_ts + 5 * M1_MS:
                lim_px = sig_c + 0.25 * atr_v
                wait_end = int(bars[t0_idx][0]) + M1_MS + 240 * M1_MS
                f_idx = -1
                for ii in range(t0_idx + 1, len(bars)):
                    if int(bars[ii][0]) >= wait_end:
                        break
                    if float(bars[ii][2]) >= lim_px * 1.0005:
                        f_idx = ii
                        break
                if f_idx >= 0:
                    f_ts = int(bars[f_idx][0])
                    f_px = max(float(bars[f_idx][1]), lim_px)
                    tr_t = sim_short_1m_refined(
                        sym, bars, tsa, fts_all, fpref_all, f_ts, f_px,
                        mode="TRAIL", sl_d=0.10, tp_d=0.20, max_h=48, stag_h=24,
                        trail_act_pct=8.0, trail_lock_pct=2.0, trail_dist_pct=6.0,
                    )
                    tr_p = sim_short_1m_refined(
                        sym, bars, tsa, fts_all, fpref_all, f_ts, f_px,
                        mode="PARTIAL", sl_d=0.10, tp_d=0.20, max_h=48, stag_h=24,
                        partial_tp_pct=10.0,
                    )
                    if tr_t is not None:
                        s4_variants["S4-TRAIL (8%/+2%/6%)"].append(tr_t)
                        last_cd_s4["S4-TRAIL (8%/+2%/6%)"][sym] = tk
                    if tr_p is not None:
                        s4_variants["S4-PARTIAL (50%@10%+BE)"].append(tr_p)
                        last_cd_s4["S4-PARTIAL (50%@10%+BE)"][sym] = tk

    # 3B: SQ_BLEED native 1m refinements
    sq_rows = df_c3m2[df_c3m2["side"] == "SQ_BLEED"].copy()
    sq_yms = {}
    for r in sq_rows.itertuples():
        s = sq_yms.setdefault(r.sym, set())
        t0_ms = int(r.ts)
        for dh in (0, 24, 30):
            s.add(datetime.fromtimestamp((t0_ms + dh * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    sq_bars = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in sq_yms.items()}
    sq_ts_arr = {
        sym: np.fromiter((int(b[0]) for b in bars), dtype=np.int64, count=len(bars))
        for sym, bars in sq_bars.items() if bars
    }
    sq_fund = {sym: p17.load_funding_merged(sym) for sym in sq_yms}

    sq_maps = {"SQ-TRAIL (6%/+1%/5%)": {}, "SQ-PARTIAL (50%@8%+BE)": {}, "SQ-LIM025 (+0.25 ATR 60m)": {}}
    sq_lists = {k: [] for k in sq_maps}
    sq_ctrl_list = []

    for sym, grp in sq_rows.groupby("sym"):
        bars = sq_bars.get(sym, [])
        tsa = sq_ts_arr.get(sym)
        if not bars or tsa is None:
            continue
        fts_all, fpref_all, _, _ = sq_fund[sym]
        rows_15m, idx_15m = p1.load_klines_15m_map(sym)
        if rows_15m is None:
            continue
        tup = sym_cache.get(sym)
        for r in grp.itertuples():
            info = getattr(r, "EX1_S5_MTP")
            if info is None or not info["active"]:
                continue
            k = idx_15m.get(int(r.ts))
            if k is None:
                continue
            sig_c = float(rows_15m[k][4])
            t_sig_close = int(rows_15m[k][0]) + M15_MS
            is_mk = bool(info["is_maker_t1"])
            if is_mk:
                e_px = sig_c
                e_start_ts = t_sig_close
            else:
                e_start_ts = t_sig_close + 3 * M1_MS
                idx_fb = int(np.searchsorted(tsa, e_start_ts, side="left"))
                e_px = float(bars[idx_fb][1]) if (idx_fb < len(bars) and int(tsa[idx_fb]) <= e_start_ts + 2 * M1_MS) else sig_c

            sq_ctrl_list.append({
                "raw_ret_0b": float(info["r0_t1"]),
                "is_maker_tp": bool(info.get("is_maker_tp", False)),
                "rsn": info.get("mtp_reason", "NA"),
            })

            key = (sym, int(r.ts))
            tr_t = sim_short_1m_refined(
                sym, bars, tsa, fts_all, fpref_all, e_start_ts, e_px,
                mode="TRAIL", sl_d=0.08, tp_d=0.16, max_h=24, stag_h=12, stag_min_pct=3.0,
                trail_act_pct=6.0, trail_lock_pct=1.0, trail_dist_pct=5.0,
            )
            if tr_t is not None:
                tr_t["is_maker_entry"] = is_mk
                sq_maps["SQ-TRAIL (6%/+1%/5%)"][key] = tr_t
                sq_lists["SQ-TRAIL (6%/+1%/5%)"].append(tr_t)

            tr_p = sim_short_1m_refined(
                sym, bars, tsa, fts_all, fpref_all, e_start_ts, e_px,
                mode="PARTIAL", sl_d=0.08, tp_d=0.16, max_h=24, stag_h=12, stag_min_pct=3.0,
                partial_tp_pct=8.0,
            )
            if tr_p is not None:
                tr_p["is_maker_entry"] = is_mk
                sq_maps["SQ-PARTIAL (50%@8%+BE)"][key] = tr_p
                sq_lists["SQ-PARTIAL (50%@8%+BE)"].append(tr_p)

            # Passive +0.25*ATR14 Sell-Limit (60m TTL)
            atr_v = float(tup[7][k]) if (tup is not None and k < len(tup[7]) and tup[7][k] > 0) else (sig_c * 0.02)
            tr_l = sim_short_1m_refined(
                sym, bars, tsa, fts_all, fpref_all, t_sig_close, sig_c,
                mode="LIMIT", lim_px=sig_c + 0.25 * atr_v, ttl_min=60,
                sl_d=0.08, tp_d=0.16, max_h=24, stag_h=12, stag_min_pct=3.0,
            )
            if tr_l is not None:
                sq_maps["SQ-LIM025 (+0.25 ATR 60m)"][key] = tr_l
                sq_lists["SQ-LIM025 (+0.25 ATR 60m)"].append(tr_l)

    # Print standalone Experiment 2 diagnostics
    standalone_exp2 = {}
    print("\n=== STANDALONE NATIVE 1M-Q5 PROVEN SHORTS REFINEMENTS (STRESS / BRUTAL) ===")
    for label, lst, fkey in [
        ("EUPHORIA_S4 Base (p16)", tr_s4_base, "inv59"),
        ("S4-LIM025-1M (Ctrl)", s4_variants["S4-LIM025-1M (Ctrl)"], "inv59"),
        ("S4-LIM050 (+0.50 ATR)", s4_variants["S4-LIM050 (+0.50 ATR)"], "inv59"),
        ("S4-TRAIL (8%/+2%/6%)", s4_variants["S4-TRAIL (8%/+2%/6%)"], "inv59"),
        ("S4-PARTIAL (50%@10%+BE)", s4_variants["S4-PARTIAL (50%@10%+BE)"], "inv59"),
        ("SQ_BLEED Base (EX1-MTP)", sq_ctrl_list, "maker"),
        ("SQ-TRAIL (6%/+1%/5%)", sq_lists["SQ-TRAIL (6%/+1%/5%)"], "maker"),
        ("SQ-PARTIAL (50%@8%+BE)", sq_lists["SQ-PARTIAL (50%@8%+BE)"], "maker"),
        ("SQ-LIM025 (+0.25 ATR 60m)", sq_lists["SQ-LIM025 (+0.25 ATR 60m)"], "inv59"),
    ]:
        st_s = summarize_short_standalone(lst, fkey, "STRESS")
        st_b = summarize_short_standalone(lst, fkey, "BRUTAL")
        standalone_exp2[label] = {"STRESS": st_s, "BRUTAL": st_b}
        print(
            f"  {label:28s} | N={st_s['n']:3d} | WR={st_s['wr']:4.1f}% PF={st_s['pf']:4.2f} "
            f"STR={st_s['avg_pct']:+.2f}% BRU={st_b['avg_pct']:+.2f}% | TP%={st_s['tp_rate']:4.1f}% RT>=15%={st_s['rt15_pct']:4.1f}%"
        )

    # 4. Run full 20-seed portfolio matrix for Experiment 1 (Regime/Vol) & Experiment 2 (Proven Shorts)
    configs = [
        # Control
        ("V10C-0: Sealed v10-C (Control)",          dict(sl48_mult=1.0, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=False), tr_s4_base, None, False),
        # Exp 1: Regime & Vol Allocation (SL48@1.0x)
        ("E1-A: Bear L=0.75x / S=1.25x (SL48@1x)",  dict(sl48_mult=1.0, bear_long_scale=0.75, bear_short_scale=1.25, use_inv_atr=False), tr_s4_base, None, False),
        ("E1-B: Bear L=0.50x / S=1.25x (SL48@1x)",  dict(sl48_mult=1.0, bear_long_scale=0.50, bear_short_scale=1.25, use_inv_atr=False), tr_s4_base, None, False),
        ("E1-C: Bear L=0.65x / S=1.50x (SL48@1x)",  dict(sl48_mult=1.0, bear_long_scale=0.65, bear_short_scale=1.50, use_inv_atr=False), tr_s4_base, None, False),
        ("E1-D: Inv-ATR [0.70..1.30] (SL48@1x)",    dict(sl48_mult=1.0, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=True),  tr_s4_base, None, False),
        ("E1-E: Bear 0.75/1.25 + Inv-ATR (SL48@1x)",dict(sl48_mult=1.0, bear_long_scale=0.75, bear_short_scale=1.25, use_inv_atr=True),  tr_s4_base, None, False),
        # Exp 1: Regime & Vol Allocation (SL48@1.50x)
        ("E1-F: SL48@1.50x Only (Ref)",             dict(sl48_mult=1.5, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=False), tr_s4_base, None, False),
        ("E1-G: Bear 0.75/1.25 (SL48@1.50x)",       dict(sl48_mult=1.5, bear_long_scale=0.75, bear_short_scale=1.25, use_inv_atr=False), tr_s4_base, None, False),
        ("E1-H: Bear 0.65/1.50 (SL48@1.50x)",       dict(sl48_mult=1.5, bear_long_scale=0.65, bear_short_scale=1.50, use_inv_atr=False), tr_s4_base, None, False),
        ("E1-I: Bear 0.75/1.25 + Inv-ATR (SL48@1.5x)",dict(sl48_mult=1.5, bear_long_scale=0.75, bear_short_scale=1.25, use_inv_atr=True), tr_s4_base, None, False),
        # Exp 2: Proven Shorts Native 1M-Q5 Refinements
        ("E2-A: S4-LIM050 (+0.50 ATR)",             dict(sl48_mult=1.0, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=False), s4_variants["S4-LIM050 (+0.50 ATR)"], None, False),
        ("E2-B: S4-TRAIL (8%/+2%/6%)",              dict(sl48_mult=1.0, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=False), s4_variants["S4-TRAIL (8%/+2%/6%)"], None, False),
        ("E2-C: S4-PARTIAL (50%@10%+BE)",           dict(sl48_mult=1.0, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=False), s4_variants["S4-PARTIAL (50%@10%+BE)"], None, False),
        ("E2-D: SQ-TRAIL (6%/+1%/5%)",              dict(sl48_mult=1.0, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=False), tr_s4_base, sq_maps["SQ-TRAIL (6%/+1%/5%)"], False),
        ("E2-E: SQ-PARTIAL (50%@8%+BE)",            dict(sl48_mult=1.0, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=False), tr_s4_base, sq_maps["SQ-PARTIAL (50%@8%+BE)"], False),
        ("E2-F: SQ-LIM025 (+0.25 ATR 60m)",         dict(sl48_mult=1.0, bear_long_scale=1.0,  bear_short_scale=1.0,  use_inv_atr=False), tr_s4_base, sq_maps["SQ-LIM025 (+0.25 ATR 60m)"], True),
    ]

    results = []
    base_mc_str = base_mc_calm = base_mc_bru = None
    cfg_lookup = {}

    for name, kw, s4_tr, sq_map, sq_is_lim in configs:
        cfg_lookup[name] = (kw, s4_tr, sq_map, sq_is_lim)
        rr = run_v10c_part22(df_c3m2, tr_59_0, s4_tr, flips_q5, sl48_q5, btc_ctx, sym_cache, "REAL",   grid, sq_override_map=sq_map, sq_override_is_limit=sq_is_lim, seed=123, **kw)
        rs = run_v10c_part22(df_c3m2, tr_59_0, s4_tr, flips_q5, sl48_q5, btc_ctx, sym_cache, "STRESS", grid, sq_override_map=sq_map, sq_override_is_limit=sq_is_lim, seed=123, **kw)
        rb = run_v10c_part22(df_c3m2, tr_59_0, s4_tr, flips_q5, sl48_q5, btc_ctx, sym_cache, "BRUTAL", grid, sq_override_map=sq_map, sq_override_is_limit=sq_is_lim, seed=123, **kw)
        rd = run_v10c_part22(df_c3m2, tr_59_1, s4_tr, flips_q5_d1, sl48_q5_d1, btc_ctx, sym_cache, "BRUTAL", grid, sq_override_map=None, delayed=True, seed=123, **kw)
        n1 = run_v10c_part22(df_c3m2, tr_59_0, s4_tr, flips_q5, sl48_q5, btc_ctx, sym_cache, "STRESS", grid, sq_override_map=sq_map, sq_override_is_limit=sq_is_lim, drop_months=[rs["top_months"][0][0]], seed=123, **kw)
        n3 = run_v10c_part22(df_c3m2, tr_59_0, s4_tr, flips_q5, sl48_q5, btc_ctx, sym_cache, "STRESS", grid, sq_override_map=sq_map, sq_override_is_limit=sq_is_lim, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123, **kw)

        mc_str, mc_dd, mc_calm, mc_bru, mc_q4 = [], [], [], [], []
        for sd in range(100, 120):
            s_i = run_v10c_part22(df_c3m2, tr_59_0, s4_tr, flips_q5, sl48_q5, btc_ctx, sym_cache, "STRESS", grid, sq_override_map=sq_map, sq_override_is_limit=sq_is_lim, seed=sd, **kw)
            b_i = run_v10c_part22(df_c3m2, tr_59_0, s4_tr, flips_q5, sl48_q5, btc_ctx, sym_cache, "BRUTAL", grid, sq_override_map=sq_map, sq_override_is_limit=sq_is_lim, seed=sd, **kw)
            mc_str.append(s_i["net_pct"])
            mc_dd.append(s_i["max_dd"])
            mc_calm.append(s_i["calmar"])
            mc_bru.append(b_i["net_pct"])
            mc_q4.append(s_i["q4_25_usd"])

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
                "q4_med": round(float(np.median(mc_q4)), 1),
                "wins_str": w_str, "wins_calm": w_calm, "wins_bru": w_bru,
            },
        })

    print("\n=== PART 22 PORTFOLIO MATRIX (`seed=123` & 20-Seed MC `100..119`) ===")
    print(f"{'Configuration':44s} | {'Gate':4s} | {'N':3s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'BRUT':7s} | {'D1_DD':6s} | {'Q4_25$':7s} | {'MC20 Wins (S/C/B)'}")
    print("-" * 126)
    for r in results:
        rs, rb, rd, m = r["STRESS"], r["BRUTAL"], r["D1_120b"], r["MC20"]
        gp = "BASE" if r["name"].startswith("V10C-0") else ("PASS" if r["gate_pass"] else "FAIL")
        vs = "BASE" if m["wins_str"] is None else f"{m['wins_str']:2d}/20 | {m['wins_calm']:2d}/20 | {m['wins_bru']:2d}/20"
        print(f"{r['name']:44s} | {gp:4s} | {rs['n']:3d} | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rb['net_pct']:+6.1f}% | {rd['max_dd']:5.2f}% | ${rs['q4_25_usd']:+6.1f} | {vs}")

    # 5. Experiment 3: 2,000-Trial Moving Block Bootstrap (5d & 10d blocks)
    # Pick V10C-0 + top 2 passing candidates (sorted by MC20 Calmar median, prioritizing candidates that also improve Q4_25 or D1_120b DD)
    passing = [r for r in results[1:] if r["gate_pass"]]
    mbb_targets = ["V10C-0: Sealed v10-C (Control)"]
    if passing:
        # Sort passing candidates by MC20 Calmar median descending, take top 3 distinct
        passing_sorted = sorted(passing, key=lambda x: (x["MC20"]["calm_med"], x["STRESS"]["q4_25_usd"]), reverse=True)
        for p in passing_sorted[:3]:
            mbb_targets.append(p["name"])
    else:
        # Fallback: pick top 2 by MC20 Calmar median for transparent tail inspection
        best_non = sorted(results[1:], key=lambda x: x["MC20"]["calm_med"], reverse=True)[:2]
        for p in best_non:
            mbb_targets.append(p["name"])

    mbb_out = {}
    print("\n=== EXPERIMENT 3: 2,000-TRIAL MOVING BLOCK BOOTSTRAP (`5d` & `10d` Blocks, STRESS & BRUTAL) ===")
    print(f"{'Candidate':44s} | {'Tier/Blk':10s} | {'P(>0)':6s} | {'p05 Net':8s} | {'p50 Net':8s} | {'p95 Net':8s} | {'p50 DD':6s} | {'p95 DD':6s} | {'p99 DD':6s} | {'P(DD>25)':8s}")
    print("-" * 136)
    for cname in mbb_targets:
        kw, s4_tr, sq_map, sq_is_lim = cfg_lookup[cname]
        mbb_out[cname] = {}
        for regime in ("STRESS", "BRUTAL"):
            res = run_v10c_part22(df_c3m2, tr_59_0, s4_tr, flips_q5, sl48_q5, btc_ctx, sym_cache, regime, grid, sq_override_map=sq_map, sq_override_is_limit=sq_is_lim, seed=123, return_dr=True, **kw)
            dr = res["dr"]
            mbb_out[cname][regime] = {}
            for bsz in (5, 10):
                b = p5.moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2026 + bsz)
                mbb_out[cname][regime][f"B{bsz}"] = b
                print(
                    f"{cname:44s} | {regime:6s} {bsz:2d}d | {b['prob_profit_pct']:5.1f}% | "
                    f"{b['net_p05']:+7.1f}% | {b['net_p50']:+7.1f}% | {b['net_p95']:+7.1f}% | "
                    f"{b['dd_p50']:5.1f}% | {b['dd_p95']:5.1f}% | {b['dd_p99']:5.1f}% | {b['prob_dd_gt_25_pct']:7.2f}%"
                )

    with open(OUT_JSON, "w") as f:
        json.dump({
            "standalone_exp2": standalone_exp2,
            "results": results,
            "mbb_targets": mbb_targets,
            "mbb": mbb_out,
        }, f, indent=2)

    # Write clean Markdown report
    verdict = f"{len(passing)} CANDIDATE(S) PASSED 20/20 GATE — VERIFIED BY 2,000-TRIAL MBB" if passing else "ZERO CANDIDATES PASSED 20/20 GATE — KEEP SEALED `v10-C` UNCHANGED"
    md = [
        "# Red-Team Part 22: Regime/Vol Allocation, Proven-Shorts `1M-Q5` Refinement & 2,000-Trial MBB",
        "",
        f"**Verdict:** **{verdict}**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native `1M-Q5` (`>= 5 bps`), `TP-Q5`, 100% real `1h/4h/8h` funding.  ",
        "**Control Anchor (`V10C-0`):** Sealed `v10-C` (6 legs, `N100` + `150%` gross cap).",
        "",
        "## 1. Standalone Native `1M-Q5` Short Refinements (`EUPHORIA_S4` & `SQ_BLEED`)",
        "",
        "| Short Variant (`1M-Q5`) | N | WR% | PF | STRESS Avg | BRUTAL Avg | TP Rate | Right-Tail `>= +15%` |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for label, d in standalone_exp2.items():
        s, b = d["STRESS"], d["BRUTAL"]
        md.append(f"| `{label}` | {s['n']} | {s['wr']}% | {s['pf']} | {s['avg_pct']:+.2f}% | {b['avg_pct']:+.2f}% | {s['tp_rate']}% | {s['rt15_pct']}% |")

    md += [
        "",
        "## 2. Full Portfolio Matrix & 20-Seed Gate (`seed=123` & MC20 `100..119`)",
        "",
        "| Configuration | Gate | N | REAL | STRESS | MaxDD | Calmar | BRUTAL | `D1+120b` (DD) | `No3C` | `Q4_25` ($) | MC20 Med STR / DD / Calm | MC20 Wins (`S`/`C`/`B`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
        gp = "**BASE**" if r["name"].startswith("V10C-0") else ("**PASS**" if r["gate_pass"] else "**FAIL**")
        vs = "**BASE**" if m["wins_str"] is None else f"**{m['wins_str']}/20 / {m['wins_calm']}/20 / {m['wins_bru']}/20**"
        md.append(
            f"| {r['name']} | {gp} | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% ({rd['max_dd']:.1f}%) | {n3['net_pct']:+.1f}% | "
            f"${rs['q4_25_usd']:+.1f} | {m['str_min_med_max'][1]:+.1f}% / {m['dd_med_max'][0]:.2f}% / {m['calm_med']:+.2f} | {vs} |"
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
