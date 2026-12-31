#!/usr/bin/env python3
"""
RED-TEAM PART 21: Orthogonal Short-Side Leg 7 Discovery (`S5`–`S8`) & `v10-C` Control Integration Audit
Native 1-Minute Queue-Clearance (`>= 5 bps`), `TP-Q5` Maker TP, 100% Real `1h/4h/8h` Perpetual Funding,
Exact Overlap vs `SQ_BLEED` / `EUPHORIA_S4`, and 20-Seed Monte Carlo Gate Against Sealed `v10-C` (6 Legs).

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
OUT_JSON = os.path.join(OUT_DIR, "v10c_leg7_shorts_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_LEG7_SHORTS_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()
p16 = SourceFileLoader("p16", os.path.join(OUT_DIR, "redteam_v10_n100_makertp.py")).load_module()
p17 = SourceFileLoader("p17", os.path.join(OUT_DIR, "redteam_v10_funding_carry.py")).load_module()
p19 = SourceFileLoader("p19", os.path.join(OUT_DIR, "redteam_flips_sl_1m_audit.py")).load_module()

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT


def build_btc_context():
    """Causal BTC 15m regime lookup: btc4h, btc24, btcVsEma30."""
    rows, _ = p1.load_klines_15m_map("BTCUSDT")
    arr = np.asarray(rows, dtype=np.float64)
    ts = arr[:, 0].astype(np.int64)
    c = arr[:, 4]
    n = len(ts)
    btc4h = np.zeros(n, dtype=np.float64)
    btc24 = np.zeros(n, dtype=np.float64)
    btc4h[16:] = np.divide(c[16:] - c[:-16], c[:-16], out=np.zeros(n - 16), where=c[:-16] > 0) * 100.0
    btc24[96:] = np.divide(c[96:] - c[:-96], c[:-96], out=np.zeros(n - 96), where=c[:-96] > 0) * 100.0
    # Causal 30-day EMA on 15m bars (span = 30 * 96 = 2880 bars)
    alpha = 2.0 / (2880.0 + 1.0)
    ema30 = np.empty(n, dtype=np.float64)
    ema30[0] = c[0]
    for i in range(1, n):
        ema30[i] = alpha * c[i] + (1.0 - alpha) * ema30[i - 1]
    btc_vs_ema30 = np.divide(c - ema30, ema30, out=np.zeros(n), where=ema30 > 0) * 100.0
    return ts, btc4h, btc24, btc_vs_ema30


def scan_short_candidates_15m(sym_cache: dict, btc_ctx):
    """
    Scan all 186 coins on closed 15m bars across OOS (`2025-10`..`2026-12`) for 4 orthogonal SHORT hypotheses:
      - S5 (DEADCAT_BEAR_SHORT): Bear regime (`btc_vs_ema30 < 0` & `btc24 < -2%`), coin bleeding (`ret24 <= -10%`),
        sharp dead-cat bounce (`ret4h >= +4.0%`), flat/neg funding (`frBps <= 2.0`), 45m stall (`c[k] < c[k-3]`).
      - S6 (POST_PUMP_LH_SHORT): 72h pump (`max72h_from_72h_ago >= +30%`), rolled over `-8%..-25%` off 72h high,
        positive funding still trapped (`5.0 <= frBps < 15.0` — strictly disjoint from `EUPHORIA_S4` >= 15b),
        45m stall (`c[k] < c[k-3]`).
      - S7 (BTC_DUMP_LAGGARD_SHORT): BTC dumping (`btc4h <= -3.0%` or `btc24 <= -5.0%`), alt stubbornly up
        (`ret4h >= +2.0%` & `ret24 >= +8.0%`), positive funding (`frBps >= 3.0`), 45m stall (`c[k] < c[k-3]`).
      - S8 (FUNDING_DECAY_UNWIND_SHORT): Recent extreme positive funding (`max_fr_24h >= +12.0b`) rolling over
        (`frBps <= max_fr_24h - 3.0` while still `frBps >= 4.0` and `< 15.0`), `ret24 >= +10.0%`, 45m stall.
    All require `qv24 >= $10M`, `atr14 > 0`, `24h` per-symbol cooldown per strategy.
    """
    btc_ts, btc4h_arr, btc24_arr, btc_ema30_arr = btc_ctx
    cands = {"S5_DEADCAT": [], "S6_POSTPUMP_LH": [], "S7_BTC_LAGGARD": [], "S8_FR_DECAY": []}

    for sym, tup in sym_cache.items():
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref = tup
        n = len(ts)
        if n < 300:
            continue

        # Precompute 4h return, 72h rolling high, 72h base return, and 24h rolling max funding causally
        ret4h = np.zeros(n, dtype=np.float64)
        ret4h[16:] = np.divide(c[16:] - c[:-16], c[:-16], out=np.zeros(n - 16), where=c[:-16] > 0) * 100.0

        # Rolling 72h (288 bars) high and low
        s_h = pd.Series(h)
        s_l = pd.Series(l)
        s_fr = pd.Series(fr_bps)
        hi72 = s_h.rolling(288, min_periods=96).max().to_numpy()
        lo72 = s_l.rolling(288, min_periods=96).min().to_numpy()
        max_fr24 = s_fr.rolling(96, min_periods=16).max().to_numpy()

        # Align BTC regime causally via searchsorted(side='right') - 1
        b_idx = np.clip(np.searchsorted(btc_ts, ts, side="right") - 1, 0, len(btc_ts) - 1)
        b4 = btc4h_arr[b_idx]
        b24 = btc24_arr[b_idx]
        be30 = btc_ema30_arr[b_idx]

        last_cd = {k: -10**18 for k in cands}

        for k in range(288, n - 1):
            tk = int(ts[k])
            if tk < OOS_START_MS or tk > OOS_END_MS:
                continue
            if qv24[k] < 10_000_000.0 or not (atr14[k] > 0) or not (c[k] > 0):
                continue
            # 45m momentum stall gate (causal closed bars)
            if not (c[k] < prev_3_c[k]):
                continue

            e_ts = tk + M15_MS  # signal known at close of bar k = open of bar k+1
            fr = float(fr_bps[k])
            r24 = float(ret24[k])
            r4 = float(ret4h[k])
            sig_close = float(c[k])
            atr_val = float(atr14[k])
            dd_from_hi72 = ((sig_close - float(hi72[k])) / float(hi72[k])) * 100.0 if hi72[k] > 0 else 0.0
            pump_72 = ((float(hi72[k]) - float(lo72[k])) / float(lo72[k])) * 100.0 if lo72[k] > 0 else 0.0

            # S5: Bear-Regime Dead-Cat Bounce Short
            if (
                tk >= last_cd["S5_DEADCAT"]
                and be30[k] < 0.0
                and b24[k] <= -2.0
                and r24 <= -10.0
                and r4 >= 4.0
                and fr <= 2.0
            ):
                cands["S5_DEADCAT"].append({
                    "sym": sym, "sigTs": tk, "eTs": e_ts, "sigClose": sig_close, "atr14": atr_val, "frBps": fr, "ret24": r24
                })
                last_cd["S5_DEADCAT"] = tk + 24 * HOUR_MS

            # S6: Post-Pump Lower-High Distribution Short (strictly disjoint from S4's fr>=15b)
            if (
                tk >= last_cd["S6_POSTPUMP_LH"]
                and pump_72 >= 35.0
                and -25.0 <= dd_from_hi72 <= -8.0
                and 5.0 <= fr < 15.0
            ):
                cands["S6_POSTPUMP_LH"].append({
                    "sym": sym, "sigTs": tk, "eTs": e_ts, "sigClose": sig_close, "atr14": atr_val, "frBps": fr, "ret24": r24
                })
                last_cd["S6_POSTPUMP_LH"] = tk + 24 * HOUR_MS

            # S7: BTC-Dump Alt-Laggard Catch-Up Short
            if (
                tk >= last_cd["S7_BTC_LAGGARD"]
                and (b4[k] <= -3.0 or b24[k] <= -5.0)
                and r4 >= 2.0
                and r24 >= 8.0
                and fr >= 3.0
            ):
                cands["S7_BTC_LAGGARD"].append({
                    "sym": sym, "sigTs": tk, "eTs": e_ts, "sigClose": sig_close, "atr14": atr_val, "frBps": fr, "ret24": r24
                })
                last_cd["S7_BTC_LAGGARD"] = tk + 24 * HOUR_MS

            # S8: Funding-Rate Decay / Crowd-Unwind Short
            if (
                tk >= last_cd["S8_FR_DECAY"]
                and max_fr24[k] >= 12.0
                and 4.0 <= fr <= float(max_fr24[k]) - 3.0
                and fr < 15.0
                and r24 >= 10.0
            ):
                cands["S8_FR_DECAY"].append({
                    "sym": sym, "sigTs": tk, "eTs": e_ts, "sigClose": sig_close, "atr14": atr_val, "frBps": fr, "ret24": r24
                })
                last_cd["S8_FR_DECAY"] = tk + 24 * HOUR_MS

    return cands


def sim_1m_short_limit_audit(
    cands,
    bars_by_sym: dict,
    fund_merged_by_sym: dict,
    *,
    lim_atr: float = 0.25,
    max_h: int = 48,
    stag_h: int = 24,
    stag_min_pct: float = 3.0,
    sl_d: float = 0.10,
    tp_d: float = 0.20,
    ttl_min: int = 240,
    entry_q_bps: float = 5.0,
    tp_q_bps: float = 5.0,
    delay_15m: bool = False,
    sl_slip: float = 0.004,
):
    """
    Native 1-minute closed-bar replay for SHORT `+lim_atr * ATR14` Sell-Limit orders:
      - Active starting minute `t+1` (`start_ts = eTs + 60_000`, or `+ 15m + 60_000` if delay_15m).
      - Entry queue clearance: `high >= lim_px * (1 + entry_q_bps / 10000)`.
      - Exact minute-by-minute SL-first ordering (`high >= stop_px`).
      - Post-Only Maker TP (`TP-Q5`): `low <= tp_px * (1 - tp_q_bps / 10000)`.
      - Causal stagnation exit at `stag_h` if unrealized < `stag_min_pct` (when `stag_h > 0`).
      - Net of 100% real `1h/4h/8h` perpetual funding settlements (+funding received by SHORT!).
    """
    trades = []
    n_total = len(cands)
    n_has_1m = 0
    n_touch_only = 0
    n_filled = 0
    n_same_min_sl = 0
    n_tp_q5 = 0
    n_stag = 0

    q_entry_mult = 1.0 + (entry_q_bps / 10_000.0)
    q_tp_mult = 1.0 - (tp_q_bps / 10_000.0)
    ts_arr_by_sym = {
        sym: np.fromiter((int(b[0]) for b in bars), dtype=np.int64, count=len(bars))
        for sym, bars in bars_by_sym.items() if bars
    }

    for c in cands:
        sym = c["sym"]
        bars = bars_by_sym.get(sym, [])
        if not bars:
            continue
        fts_all, fpref_all, _, _ = fund_merged_by_sym[sym]

        base_ts = int(c["eTs"]) + (M15_MS if delay_15m else 0)
        ts_arr = ts_arr_by_sym[sym]
        t0_idx = int(np.searchsorted(ts_arr, base_ts, side="left"))
        if t0_idx >= len(bars) or int(ts_arr[t0_idx]) > base_ts + 5 * M1_MS:
            continue
        n_has_1m += 1

        lim_px = float(c["sigClose"]) + lim_atr * float(c["atr14"])
        if not (lim_px > 0):
            continue

        active_start_ts = int(bars[t0_idx][0]) + M1_MS
        wait_end_ts = active_start_ts + ttl_min * M1_MS

        touched = False
        f_idx = -1
        for i in range(t0_idx + 1, len(bars)):
            bt = int(bars[i][0])
            if bt >= wait_end_ts:
                break
            hi = float(bars[i][2])
            if hi >= lim_px:
                touched = True
            if hi >= lim_px * q_entry_mult:
                f_idx = i
                break

        if f_idx < 0:
            if touched:
                n_touch_only += 1
            continue

        n_filled += 1
        e_ts = int(bars[f_idx][0])
        e_px = max(float(bars[f_idx][1]), lim_px)
        stop_px = e_px * (1.0 + sl_d)
        tp_px = e_px * (1.0 - tp_d)
        stag_ms = e_ts + stag_h * HOUR_MS if stag_h > 0 else 10**18
        end_ms = e_ts + max_h * HOUR_MS

        raw_ret_0b = None
        exit_ts = end_ms
        rsn = "TIME"
        is_maker_tp = False
        last_b = bars[f_idx]

        for i in range(f_idx, len(bars)):
            b = bars[i]
            bt = int(b[0])
            if bt >= end_ms:
                break
            last_b = b
            o, h, l, cl = float(b[1]), float(b[2]), float(b[3]), float(b[4])

            # Conservative SL-first ordering
            if h >= stop_px:
                f_acc = p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0  # SHORT receives positive funding
                ref_o = stop_px if i == f_idx else o
                xp = max(stop_px, ref_o) * (1.0 + sl_slip)
                raw_ret_0b = max(-100.0, ((e_px - xp) / e_px) * 100.0 + f_acc)
                exit_ts = bt + M1_MS
                rsn = "SL"
                if i == f_idx:
                    n_same_min_sl += 1
                break

            if l <= tp_px * q_tp_mult:
                f_acc = p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0
                raw_ret_0b = tp_d * 100.0 + f_acc
                exit_ts = bt + M1_MS
                rsn = "TP"
                is_maker_tp = True
                n_tp_q5 += 1
                break

            if stag_h > 0 and bt >= stag_ms:
                unr = ((e_px - cl) / e_px) * 100.0
                if unr < stag_min_pct:
                    f_acc = p1.fsum(fts_all, fpref_all, e_ts, bt + M1_MS) * 100.0
                    raw_ret_0b = max(-100.0, unr + f_acc)
                    exit_ts = bt + M1_MS
                    rsn = "STAG"
                    n_stag += 1
                    break

        if raw_ret_0b is None:
            bt = int(last_b[0])
            f_end = p1.fsum(fts_all, fpref_all, e_ts, bt + M1_MS) * 100.0
            raw_ret_0b = max(-100.0, ((e_px - float(last_b[4])) / e_px) * 100.0 + f_end)
            exit_ts = bt + M1_MS
            rsn = "TIME"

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
            "fund_bps": round(p1.fsum(fts_all, fpref_all, e_ts, exit_ts) * 10_000.0, 2),
        })

    diag = {
        "n_total": n_total,
        "n_has_1m": n_has_1m,
        "n_filled": n_filled,
        "fill_rate_pct": round(100.0 * n_filled / max(1, n_has_1m), 1),
        "n_touch_only_missed_q5": n_touch_only,
        "n_same_min_sl": n_same_min_sl,
        "n_tp_q5": n_tp_q5,
        "n_stag": n_stag,
    }
    return trades, diag


def run_v10c_integrated(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4_mtp,
    extra_legs: list,  # list of (bucket_name, trades_list, mult, direction)
    regime: str,
    grid: np.ndarray,
    delayed: bool = False,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
):
    """Exact sealed `v10-C` (6-leg) simulator with optional extra LONG/SHORT legs under N100 + 150% gross cap."""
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

    for bname, tr_list, mult, direction in extra_legs:
        for tr in tr_list:
            if drop_months and tr["ym"] in drop_months:
                continue
            if drop_coins and tr["sym"] in drop_coins:
                continue
            tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
            events.append({
                "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
                "src": bname, "sym": tr["sym"], "side": bname, "dir": direction, "ym": tr["ym"],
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
    q4_25 = sum(v for k, v in m_pnl.items() if k <= "2025-12")
    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)

    return {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "q4_25_usd": round(q4_25, 1),
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
        "leg_counts": {k: len(v) for k, v in leg_exec.items()},
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 21: ORTHOGONAL SHORT LEG 7 DISCOVERY (S5–S8) & v10-C AUDIT ===")

    # 1. Build 15m universe cache + BTC context
    btc_ctx = build_btc_context()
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

    # 2. Scan S5–S8 candidates & preload 1m bars + merged 6-vault funding
    cand_map = scan_short_candidates_15m(sym_cache, btc_ctx)
    print("\n15m Candidate Counts (OOS 2025-10..2026-12):")
    for k, v in cand_map.items():
        print(f"  {k:16s}: {len(v)} candidates")

    yms_needed = {}
    for lst in cand_map.values():
        for c in lst:
            tc = int(c["eTs"])
            s = yms_needed.setdefault(c["sym"], set())
            for d_h in (0, 24, 56):
                s.add(datetime.fromtimestamp((tc + d_h * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_1m = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_needed.items()}
    fund_merged = {sym: p17.load_funding_merged(sym) for sym in yms_needed}

    # Replay each S5–S8 on native 1m Q5 + TP-Q5 + 100% real funding
    short_trades = {}
    short_trades_d1 = {}
    short_diags = {}
    short_stats = {}

    for k, clist in cand_map.items():
        tr0, dg = sim_1m_short_limit_audit(clist, bars_1m, fund_merged, lim_atr=0.25, max_h=48, stag_h=24, sl_d=0.10, tp_d=0.20)
        tr1, _ = sim_1m_short_limit_audit(clist, bars_1m, fund_merged, lim_atr=0.25, max_h=48, stag_h=24, sl_d=0.10, tp_d=0.20, delay_15m=True)
        short_trades[k] = tr0
        short_trades_d1[k] = tr1
        short_diags[k] = dg
        short_stats[k] = {
            "REAL": p19.summarize_standalone(tr0, "REAL"),
            "STRESS": p19.summarize_standalone(tr0, "STRESS"),
            "BRUTAL": p19.summarize_standalone(tr0, "BRUTAL"),
        }

    # 3. Reconstruct exact sealed `v10-C` (6 legs) control anchor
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

    # Load v10-C's SL48 & FLIPS 1M-Q5 trades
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

    # Overlap check against SQ_BLEED and EUPHORIA_S4
    sq_items = [{"sym": r.sym, "ts": int(r.ts)} for r in df_c3m2[df_c3m2["side"] == "SQ_BLEED"].itertuples()]
    overlaps = {}
    print("\n=== 1. STANDALONE NATIVE 1M-Q5 SHORT AUDIT (S5–S8) ===")
    for k in ["S5_DEADCAT", "S6_POSTPUMP_LH", "S7_BTC_LAGGARD", "S8_FR_DECAY"]:
        d = short_diags[k]
        sr, ss, sb = short_stats[k]["REAL"], short_stats[k]["STRESS"], short_stats[k]["BRUTAL"]
        ov_s4 = p19.compute_overlap(short_trades[k], tr_s4_q5_mtp)
        ov_sq = p19.compute_overlap(short_trades[k], sq_items)
        overlaps[k] = {"vs_S4": ov_s4, "vs_SQ": ov_sq}
        print(
            f"  {k:16s} | fill={d['n_filled']:3d}/{d['n_has_1m']:3d} ({d['fill_rate_pct']:4.1f}%) | "
            f"WR={ss['wr']:4.1f}% PF={ss['pf']:4.2f} REAL={sr['avg_pct']:+.2f}% STR={ss['avg_pct']:+.2f}% BRU={sb['avg_pct']:+.2f}% "
            f"Ex3C={ss['ex3c_avg']:+.2f}% Fund={ss['mean_fund_bps']:+.1f}b | ov8h(S4/SQ)={ov_s4['pct_within_8h']}%/{ov_sq['pct_within_8h']}%"
        )
        print(f"    Eras (STRESS): {ss['eras']}")

    # 4. Integrate against sealed v10-C control (plus SL48 sizing check)
    v10c_base_0 = [("FLIPS_INV8H", flips_q5, 1.0, "LONG"), ("SL48_LIM", sl48_q5, 1.0, "LONG")]
    v10c_base_1 = [("FLIPS_INV8H", flips_q5_d1, 1.0, "LONG"), ("SL48_LIM", sl48_q5_d1, 1.0, "LONG")]

    variants = [
        ("V10C-0: Sealed v10-C (6 Legs)", v10c_base_0, v10c_base_1),
        ("V10C + SL48@1.50x", [("FLIPS_INV8H", flips_q5, 1.0, "LONG"), ("SL48_LIM", sl48_q5, 1.5, "LONG")],
                              [("FLIPS_INV8H", flips_q5_d1, 1.0, "LONG"), ("SL48_LIM", sl48_q5_d1, 1.5, "LONG")]),
    ]
    for k in ["S5_DEADCAT", "S6_POSTPUMP_LH", "S7_BTC_LAGGARD", "S8_FR_DECAY"]:
        if len(short_trades[k]) >= 10:
            variants.append((
                f"V10C + {k} (1.0x)",
                v10c_base_0 + [(k, short_trades[k], 1.0, "SHORT")],
                v10c_base_1 + [(k, short_trades_d1[k], 1.0, "SHORT")],
            ))

    results = []
    base_mc_str = base_mc_calm = base_mc_bru = None
    for name, ex0, ex1 in variants:
        rr = run_v10c_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "REAL",   grid, seed=123)
        rs = run_v10c_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "STRESS", grid, seed=123)
        rb = run_v10c_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "BRUTAL", grid, seed=123)
        rd = run_v10c_integrated(df_c3m2, tr_59_1, tr_s4_q5_mtp, ex1, "BRUTAL", grid, delayed=True, seed=123)
        n1 = run_v10c_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "STRESS", grid, drop_months=[rs["top_months"][0][0]], seed=123)
        n3 = run_v10c_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "STRESS", grid, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123)

        mc_str, mc_dd, mc_calm, mc_bru = [], [], [], []
        for sd in range(100, 120):
            s_i = run_v10c_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "STRESS", grid, seed=sd)
            b_i = run_v10c_integrated(df_c3m2, tr_59_0, tr_s4_q5_mtp, ex0, "BRUTAL", grid, seed=sd)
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

    print("\n=== 2. v10-C CONTROL INTEGRATION TABLE (`seed=123`, N100 + 150% Gross Cap) ===")
    print(f"{'Configuration':30s} | {'Gate':4s} | {'N':3s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'Shrp':5s} | {'BRUT':7s} | {'Q4_25$':7s} | {'No3C':7s} | {'MC20 Wins (STR/Calm/BRU)'}")
    print("-" * 138)
    for r in results:
        rr, rs, rb, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["No3C"], r["MC20"]
        gp = "BASE" if r["name"].startswith("V10C-0") else ("PASS" if r["gate_pass"] else "FAIL")
        vs = "BASE" if m["wins_str"] is None else f"{m['wins_str']}/20 | {m['wins_calm']}/20 | {m['wins_bru']}/20"
        print(f"{r['name']:30s} | {gp:4s} | {rs['n']:3d} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | ${rs['q4_25_usd']:+6.1f} | {n3['net_pct']:+6.1f}% | {vs}")

    with open(OUT_JSON, "w") as f:
        json.dump({
            "standalone": {k: {"diag": short_diags[k], "stats": short_stats[k], "overlap": overlaps[k]} for k in cand_map},
            "results": results,
        }, f, indent=2)

    any_pass = any(r["gate_pass"] for r in results)
    verdict = "CANDIDATE PASSED 20/20 GATE — READY FOR TAIL-RISK BOOTSTRAP" if any_pass else "NO FULL 20/20 GATE PASS — KEEP SEALED `v10-C` UNCHANGED"

    md = [
        "# Red-Team Part 21: Orthogonal Short-Side Leg 7 Discovery (`S5`–`S8`) & `v10-C` Sizing Audit",
        "",
        f"**Verdict:** **{verdict}**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native 1m `Q5` (`>= 5 bps`), `TP-Q5`, 100% real `1h/4h/8h` perpetual funding.  ",
        "**Control Anchor (`V10C-0`):** Sealed `v10-C` (6 legs: `FLUSH_L`, `SQ_BLEED`, `INV8H_REVERSAL`, `EUPHORIA_S4`, `SL48_LIM`, `FLIPS_INV8H`).",
        "",
        "## 1. Standalone Native `1M-Q5` Short-Side Discovery (`S5`–`S8`)",
        "",
        "| Candidate (`1M-Q5`) | Filled / 1m-Cov | WR% | PF | REAL | STRESS | BRUTAL | Ex-Top3C | Mean Fund | Overlap `<=8h` (`S4`/`SQ`) | Eras (`STRESS`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |",
    ]
    for k in ["S5_DEADCAT", "S6_POSTPUMP_LH", "S7_BTC_LAGGARD", "S8_FR_DECAY"]:
        d = short_diags[k]
        sr, ss, sb = short_stats[k]["REAL"], short_stats[k]["STRESS"], short_stats[k]["BRUTAL"]
        ov = overlaps[k]
        e_str = f"Q4_25 {ss['eras']['Q4_25']} / H1_26 {ss['eras']['H1_26']} / H2_26 {ss['eras']['H2_26']}"
        md.append(
            f"| `{k}` | {d['n_filled']}/{d['n_has_1m']} ({d['fill_rate_pct']}%) | {ss['wr']}% | {ss['pf']} | "
            f"{sr['avg_pct']:+.2f}% | {ss['avg_pct']:+.2f}% | {sb['avg_pct']:+.2f}% | {ss['ex3c_avg']:+.2f}% | "
            f"{ss['mean_fund_bps']:+.1f}b | {ov['vs_S4']['pct_within_8h']}% / {ov['vs_SQ']['pct_within_8h']}% | {e_str} |"
        )

    md += [
        "",
        "## 2. Integration Audit Against Sealed `v10-C` (`seed=123` & 20-Seed MC `100..119`)",
        "",
        "| Configuration | Gate | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | `D1+120b` | `No3C` | `Q4_25` ($) | MC20 Wins (`STR`/`Calm`/`BRU`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
        gp = "**BASE**" if r["name"].startswith("V10C-0") else ("**PASS**" if r["gate_pass"] else "**FAIL**")
        vs = "**BASE**" if m["wins_str"] is None else f"**{m['wins_str']}/20 / {m['wins_calm']}/20 / {m['wins_bru']}/20**"
        md.append(
            f"| {r['name']} | {gp} | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% | "
            f"${rs['q4_25_usd']:+.1f} | {vs} |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
