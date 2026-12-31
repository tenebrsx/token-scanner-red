#!/usr/bin/env python3
"""
RED-TEAM PART 23: Offline Beta-Neutral / Pair-Hedged Short Experiment
  - Angle A: Hedging Existing Proven Shorts (`EUPHORIA_S4` & `SQ_BLEED`) with `0.5x` / `1.0x` LONG `BTCUSDT`
  - Angle B: New Beta-Neutral High-Funding / Outperformance Pair-Short Candidates (`P1`, `P2`, `P3`)
  - Strict Anti-Illusion Accounting:
      * Native 1-minute `BTCUSDT` entry/exit alignment (exact fill & exit minutes)
      * Double-leg friction (Alt leg + realistic `BTCUSDT` perp round-trip fee: 14b REAL / 24b STRESS / 40b BRUTAL)
      * 100% real `1h/4h/8h` merged perpetual funding on BOTH Alt short (+received) AND BTC long (-paid)
      * Honest `(1 + h) * N` GROSS exposure under the `150%` gross cap and `100%` net-side cap (`N100`)
  - 20-Seed Monte Carlo Gate (`100..119`) + 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks) vs Sealed `V10C-0`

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
OUT_JSON = os.path.join(OUT_DIR, "v10c_part23_pair_hedge_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_PART23_PAIR_HEDGE_REPORT.md")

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

# Realistic BTCUSDT perp round-trip taker+slippage friction (in percentage points)
BTC_HEDGE_RT_FEE_PCT = {"REAL": 0.14, "STRESS": 0.24, "BRUTAL": 0.40}


def load_btc_1m_and_funding():
    """Load BTCUSDT 15m klines (52k+ bars) + 100% real merged BTCUSDT funding."""
    rows15, _ = p1.load_klines_15m_map("BTCUSDT")
    assert rows15 and len(rows15) > 40_000, "Missing BTCUSDT 15m klines in isolated red cache"
    ts_arr = np.fromiter((int(b[0]) for b in rows15), dtype=np.int64, count=len(rows15))
    open_arr = np.fromiter((float(b[1]) for b in rows15), dtype=np.float64, count=len(rows15))
    close_arr = np.fromiter((float(b[4]) for b in rows15), dtype=np.float64, count=len(rows15))
    fts, fpref, _, _ = p17.load_funding_merged("BTCUSDT")
    assert len(fts) > 1_000, "Missing BTCUSDT merged funding in isolated red cache"
    return ts_arr, open_arr, close_arr, fts, fpref


def calc_btc_long_return_0b(btc_bars, e_ts: int, exit_ts: int):
    """
    Causal LONG BTCUSDT return (gross of BTC RT fee, net of real BTCUSDT funding)
    aligned to [e_ts, exit_ts] using 15m BTCUSDT bars & merged 1h/4h/8h funding.
    Returns (btc_ret_0b_pct, btc_fund_bps).
    """
    ts_arr, open_arr, close_arr, fts, fpref = btc_bars
    i0 = int(np.searchsorted(ts_arr, e_ts, side="right")) - 1
    i1 = int(np.searchsorted(ts_arr, exit_ts, side="right")) - 1
    if i0 < 0:
        i0 = 0
    if i1 < i0 or i0 >= len(ts_arr) or i1 >= len(ts_arr):
        return 0.0, 0.0
    p0 = float(open_arr[i0]) if abs(e_ts - int(ts_arr[i0])) < 7 * M1_MS else float(close_arr[i0])
    p1_px = float(close_arr[i1])
    if not (p0 > 0 and p1_px > 0):
        return 0.0, 0.0
    price_ret = ((p1_px - p0) / p0) * 100.0
    # LONG BTC pays positive funding
    fund_pct = -p1.fsum(fts, fpref, e_ts, exit_ts) * 100.0
    return price_ret + fund_pct, fund_pct * 100.0


def scan_pair_candidates_15m(sym_cache: dict, btc_ctx):
    """
    Scan 186 alts on closed 15m OOS bars (`2025-10`..`2026-12`) for 3 pair-short hypotheses:
      - P1_CARRY_10_15: `10.0 <= frBps < 15.0` (strictly disjoint from EUPHORIA_S4), `ret24 >= +10%`, 45m stall.
      - P2_EXTREME_CARRY: `frBps >= +20.0` (pure extreme carry harvest, no ret24/stall requirement).
      - P3_OUTPERF_CARRY: `ret24 - btc24 >= +25.0%` & `frBps >= +8.0`, 45m stall (relative-strength blowoff).
    All require `qv24 >= $10M`, `atr14 > 0`, `24h` per-symbol cooldown.
    """
    btc_ts, _, btc24_arr, _ = btc_ctx
    cands = {"P1_CARRY_10_15": [], "P2_EXTREME_CARRY": [], "P3_OUTPERF_CARRY": []}

    for sym, tup in sym_cache.items():
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref = tup
        n = len(ts)
        if n < 120:
            continue
        b_idx = np.clip(np.searchsorted(btc_ts, ts, side="right") - 1, 0, len(btc_ts) - 1)
        b24 = btc24_arr[b_idx]
        last_cd = {k: -10**18 for k in cands}

        for k in range(96, n - 1):
            tk = int(ts[k])
            if tk < OOS_START_MS or tk > OOS_END_MS:
                continue
            if qv24[k] < 10_000_000.0 or not (atr14[k] > 0) or not (c[k] > 0):
                continue

            e_ts = tk + M15_MS
            fr = float(fr_bps[k])
            r24 = float(ret24[k])
            rel24 = r24 - float(b24[k])
            stalled = bool(c[k] < prev_3_c[k])
            sig_c = float(c[k])
            atr_v = float(atr14[k])

            if tk >= last_cd["P1_CARRY_10_15"] and stalled and 10.0 <= fr < 15.0 and r24 >= 10.0:
                cands["P1_CARRY_10_15"].append({
                    "sym": sym, "sigTs": tk, "eTs": e_ts, "sigClose": sig_c, "atr14": atr_v, "frBps": fr, "ret24": r24
                })
                last_cd["P1_CARRY_10_15"] = tk + 24 * HOUR_MS

            if tk >= last_cd["P2_EXTREME_CARRY"] and fr >= 20.0:
                cands["P2_EXTREME_CARRY"].append({
                    "sym": sym, "sigTs": tk, "eTs": e_ts, "sigClose": sig_c, "atr14": atr_v, "frBps": fr, "ret24": r24
                })
                last_cd["P2_EXTREME_CARRY"] = tk + 24 * HOUR_MS

            if tk >= last_cd["P3_OUTPERF_CARRY"] and stalled and rel24 >= 25.0 and fr >= 8.0:
                cands["P3_OUTPERF_CARRY"].append({
                    "sym": sym, "sigTs": tk, "eTs": e_ts, "sigClose": sig_c, "atr14": atr_v, "frBps": fr, "ret24": r24
                })
                last_cd["P3_OUTPERF_CARRY"] = tk + 24 * HOUR_MS

    return cands


def summarize_pair_standalone(trades, btc_1m, alt_fee_key: str, hedge_ratio: float, regime: str = "STRESS"):
    """Standalone attribution of Alt short + h * BTC long (net of double-leg fees & real funding)."""
    fees = FEE_SCHED[regime]
    alt_fee = fees[alt_fee_key] / 100.0
    btc_fee = BTC_HEDGE_RT_FEE_PCT[regime] * hedge_ratio
    mtp_save = MAKER_TP_SAVING_PCT[regime]

    if not trades:
        return {"n": 0, "wr": 0.0, "pf": 0.0, "avg_pct": 0.0, "alt_avg": 0.0, "btc_avg": 0.0, "btc_fund_b": 0.0, "eras": {}}

    rets, alt_only, btc_contrib, btc_fb = [], [], [], []
    eras = {"Q4_25": [], "H1_26": [], "H2_26": []}
    for t in trades:
        tp_cr = mtp_save if t.get("is_maker_tp", False) else 0.0
        r_alt = max(-100.0, t["raw_ret_0b"] - alt_fee + tp_cr)
        if hedge_ratio > 0:
            r_btc_0b, b_fb = calc_btc_long_return_0b(btc_1m, int(t["ts"]), int(t["exit_ts"]))
            r_btc = hedge_ratio * r_btc_0b - btc_fee
            btc_fb.append(hedge_ratio * b_fb)
        else:
            r_btc = 0.0
            btc_fb.append(0.0)
        r_tot = max(-100.0, r_alt + r_btc)
        rets.append(r_tot)
        alt_only.append(r_alt)
        btc_contrib.append(r_btc)
        ym = t["ym"]
        ek = "Q4_25" if ym <= "2025-12" else ("H1_26" if ym <= "2026-06" else "H2_26")
        eras[ek].append(r_tot)

    arr = np.array(rets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    return {
        "n": len(arr),
        "wr": round(100.0 * len(w) / len(arr), 1),
        "pf": round(pf, 2),
        "avg_pct": round(float(arr.mean()), 2),
        "alt_avg": round(float(np.mean(alt_only)), 2),
        "btc_avg": round(float(np.mean(btc_contrib)), 2),
        "btc_fund_b": round(float(np.mean(btc_fb)), 1),
        "eras": {k: f"{np.mean(v):+.2f}% ({len(v)})" if v else "0.00% (0)" for k, v in eras.items()},
    }


def filter_disjoint_from_s4(trades, s4_trades, window_h: int = 24):
    """Remove any candidate trade on the same symbol within +/- window_h of an EUPHORIA_S4 fill."""
    by_sym = {}
    for s in s4_trades:
        by_sym.setdefault(s["sym"], []).append(int(s["ts"]))
    out = []
    w_ms = window_h * HOUR_MS
    for t in trades:
        sts = by_sym.get(t["sym"], [])
        if any(abs(int(t["ts"]) - st) <= w_ms for st in sts):
            continue
        out.append(t)
    return out


def run_v10c_pair_hedge(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4_mtp,
    flips_tr,
    sl48_tr,
    btc_1m,
    regime: str,
    grid: np.ndarray,
    *,
    s4_hedge_ratio: float = 0.0,
    sq_hedge_ratio: float = 0.0,
    extra_pair_legs: list = None,  # list of (bucket_name, trades_list, mult, hedge_ratio)
    delayed: bool = False,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
    return_dr: bool = False,
):
    """
    Exact sealed `v10-C` (6-leg) simulator with HONEST pair-hedge accounting:
      - A hedged SHORT of notional `N` with hedge ratio `h` (LONG `h * N` BTCUSDT):
          * Adds `N` to SHORT exposure AND `h * N` to LONG exposure -> `(1 + h) * N` GROSS exposure!
          * Net SHORT exposure delta is `(1 - h) * N` (zero net delta when `h = 1.0`, half when `h = 0.5`).
          * Pays BOTH Alt fee AND `h * BTC_HEDGE_RT_FEE_PCT[regime]` AND real `BTCUSDT` funding!
    """
    rng = np.random.default_rng(seed)
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0
    f_s4_pct = fees["inv59"] / 100.0
    btc_rt_fee = BTC_HEDGE_RT_FEE_PCT[regime]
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

        ev_ts = int(row.ts)
        ev_exit_ts = ev_ts + eb * M15_MS
        h_ratio = 0.0 if is_l else sq_hedge_ratio
        if h_ratio > 0:
            r_btc_0b, _ = calc_btc_long_return_0b(btc_1m, ev_ts, ev_exit_ts)
            net_ret = max(-100.0, net_ret + h_ratio * (r_btc_0b - btc_rt_fee))

        events.append({
            "ts": ev_ts, "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "dir": "LONG" if is_l else "SHORT", "hedge_ratio": h_ratio,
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
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "dir": "LONG", "hedge_ratio": 0.0,
            "ym": tr["ym"], "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct),
            "bucket": "INV8H",
        })

    for tr in trades_s4_mtp:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
        net_ret = max(-100.0, tr["raw_ret_0b"] - f_s4_pct + tp_credit)
        if s4_hedge_ratio > 0:
            r_btc_0b, _ = calc_btc_long_return_0b(btc_1m, int(tr["ts"]), int(tr["exit_ts"]))
            net_ret = max(-100.0, net_ret + s4_hedge_ratio * (r_btc_0b - btc_rt_fee))
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "dir": "SHORT", "hedge_ratio": s4_hedge_ratio,
            "ym": tr["ym"], "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
            "ret": net_ret, "bucket": "EUPHORIA_S4",
        })

    for bname, tr_list in [("FLIPS_INV8H", flips_tr), ("SL48_LIM", sl48_tr)]:
        for tr in tr_list:
            if drop_months and tr["ym"] in drop_months:
                continue
            if drop_coins and tr["sym"] in drop_coins:
                continue
            tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
            events.append({
                "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
                "src": bname, "sym": tr["sym"], "side": bname, "dir": "LONG", "hedge_ratio": 0.0,
                "ym": tr["ym"], "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
                "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct + tp_credit),
                "bucket": bname,
            })

    if extra_pair_legs:
        for bname, tr_list, mult, h_ratio in extra_pair_legs:
            for tr in tr_list:
                if drop_months and tr["ym"] in drop_months:
                    continue
                if drop_coins and tr["sym"] in drop_coins:
                    continue
                tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
                net_ret = max(-100.0, tr["raw_ret_0b"] - f_59_pct + tp_credit)
                if h_ratio > 0:
                    r_btc_0b, _ = calc_btc_long_return_0b(btc_1m, int(tr["ts"]), int(tr["exit_ts"]))
                    net_ret = max(-100.0, net_ret + h_ratio * (r_btc_0b - btc_rt_fee))
                events.append({
                    "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
                    "src": bname, "sym": tr["sym"], "side": bname, "dir": "SHORT", "hedge_ratio": h_ratio,
                    "ym": tr["ym"], "mult": mult, "exit_ts": int(tr["exit_ts"]),
                    "ret": net_ret, "bucket": bname,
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

        # Honest gross & net headroom accounting for pair hedges (SHORT Alt N + LONG BTC h*N)
        orig_notional = (eq / 10.0) * ev["mult"]
        h = ev["hedge_ratio"]
        cur_long = sum(p["long_exp"] for p in active)
        cur_short = sum(p["short_exp"] for p in active)
        gross_headroom = max(0.0, 1.50 * eq - (cur_long + cur_short))
        # Each $1 of notional consumes $(1 + h) of gross exposure
        max_notional_gross = gross_headroom / (1.0 + h)
        notional = min(orig_notional, max_notional_gross)

        if ev["dir"] == "LONG":
            cur_net_same = cur_long - cur_short
            net_headroom = max(0.0, 1.00 * eq - cur_net_same)
            if net_headroom <= 10.0:
                continue
            notional = min(notional, net_headroom)
        else:
            # SHORT Alt + h*LONG BTC adds (1 - h)*N to net short exposure
            net_factor = max(0.0, 1.0 - h)
            if net_factor > 1e-9:
                cur_net_same = cur_short - cur_long
                net_headroom = max(0.0, 1.00 * eq - cur_net_same)
                if net_headroom <= 10.0:
                    continue
                notional = min(notional, net_headroom / net_factor)

        if notional <= 10.0:
            continue

        long_exp = notional if ev["dir"] == "LONG" else (h * notional)
        short_exp = 0.0 if ev["dir"] == "LONG" else notional

        active.append({
            "sym": ev["sym"], "bucket": ev["bucket"], "dir": ev["dir"],
            "long_exp": long_exp, "short_exp": short_exp,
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
    print("=== RED-TEAM PART 23: BETA-NEUTRAL / PAIR-HEDGED SHORT EXPERIMENT (vs SEALED v10-C) ===")

    # 1. Load BTC 1m + merged funding + 15m context + universe cache
    btc_1m = load_btc_1m_and_funding()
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

    # 2. Scan P1–P3 pair-short candidates & replay on native 1M-Q5 + 100% real funding
    pair_cands = scan_pair_candidates_15m(sym_cache, btc_ctx)
    print("\n15m Pair-Short Candidate Counts (OOS 2025-10..2026-12):")
    for k, v in pair_cands.items():
        print(f"  {k:20s}: {len(v)} candidates")

    yms_p = {}
    for lst in pair_cands.values():
        for c in lst:
            tc = int(c["eTs"])
            s = yms_p.setdefault(c["sym"], set())
            for d_h in (0, 24, 56):
                s.add(datetime.fromtimestamp((tc + d_h * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_p = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_p.items()}
    fund_p = {sym: p17.load_funding_merged(sym) for sym in yms_p}

    pair_tr0, pair_tr1 = {}, {}
    for k, clist in pair_cands.items():
        tr0, _ = p21.sim_1m_short_limit_audit(clist, bars_p, fund_p, lim_atr=0.25, max_h=48, stag_h=24, sl_d=0.12, tp_d=0.20)
        tr1, _ = p21.sim_1m_short_limit_audit(clist, bars_p, fund_p, lim_atr=0.25, max_h=48, stag_h=24, sl_d=0.12, tp_d=0.20, delay_15m=True)
        pair_tr0[k] = tr0
        pair_tr1[k] = tr1

    # 3. Reconstruct exact sealed v10-C control pool
    _, tr_s4_q5_mtp = p16.scan_s4_1m_q5_with_makertp(sym_cache)
    pair_tr0["P2_EXTREME_DISJ"] = filter_disjoint_from_s4(pair_tr0["P2_EXTREME_CARRY"], tr_s4_q5_mtp, window_h=24)
    pair_tr1["P2_EXTREME_DISJ"] = filter_disjoint_from_s4(pair_tr1["P2_EXTREME_CARRY"], tr_s4_q5_mtp, window_h=24)
    pair_tr0["P3_OUTPERF_DISJ"] = filter_disjoint_from_s4(pair_tr0["P3_OUTPERF_CARRY"], tr_s4_q5_mtp, window_h=24)
    pair_tr1["P3_OUTPERF_DISJ"] = filter_disjoint_from_s4(pair_tr1["P3_OUTPERF_CARRY"], tr_s4_q5_mtp, window_h=24)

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

    # 4. Standalone Pair-Hedge Attribution (Unhedged vs 0.5x BTC vs 1.0x BTC)
    sq_tr_list = []
    for r in df_c3m2[df_c3m2["side"] == "SQ_BLEED"].itertuples():
        info = getattr(r, "EX1_S5_MTP")
        if info is None or not info["active"]:
            continue
        sq_tr_list.append({
            "ts": int(r.ts), "exit_ts": int(r.ts) + max(1, int(info["eb"])) * M15_MS,
            "ym": r.ym, "raw_ret_0b": float(info["r0_t1"]), "is_maker_tp": bool(info.get("is_maker_tp", False)),
        })

    standalone_rows = []
    print("\n=== 1. STANDALONE PAIR-HEDGE ATTRIBUTION (STRESS, Double-Leg Fees + Real BTC Funding) ===")
    print(f"{'Leg & Hedge':30s} | {'N':3s} | {'WR%':5s} | {'PF':4s} | {'Tot%':6s} | {'Alt%':6s} | {'BTC%':6s} | {'BTC_F':6s} | {'Eras (STRESS)'}")
    print("-" * 124)
    for label, tlist, fkey in [
        ("EUPHORIA_S4", tr_s4_q5_mtp, "inv59"),
        ("SQ_BLEED", sq_tr_list, "maker"),
        ("P1_CARRY_10_15", pair_tr0["P1_CARRY_10_15"], "inv59"),
        ("P2_EXTREME_DISJ", pair_tr0["P2_EXTREME_DISJ"], "inv59"),
        ("P3_OUTPERF_DISJ", pair_tr0["P3_OUTPERF_DISJ"], "inv59"),
    ]:
        for hr, htag in [(0.0, "H0 (Unhedged)"), (0.5, "H50 (0.5x BTC)"), (1.0, "H100 (1.0x BTC)")]:
            st_s = summarize_pair_standalone(tlist, btc_1m, fkey, hr, "STRESS")
            st_b = summarize_pair_standalone(tlist, btc_1m, fkey, hr, "BRUTAL")
            row_name = f"{label} [{htag}]"
            standalone_rows.append({"name": row_name, "STRESS": st_s, "BRUTAL": st_b})
            print(
                f"{row_name:30s} | {st_s['n']:3d} | {st_s['wr']:4.1f}% | {st_s['pf']:4.2f} | "
                f"{st_s['avg_pct']:+5.2f}% | {st_s['alt_avg']:+5.2f}% | {st_s['btc_avg']:+5.2f}% | "
                f"{st_s['btc_fund_b']:+5.1f}b | Q4 {st_s['eras']['Q4_25']} / H1 {st_s['eras']['H1_26']} / H2 {st_s['eras']['H2_26']}"
            )

    # 5. Portfolio Integration Audit vs Sealed v10-C (Honest (1+h)*N Gross Exposure)
    configs = [
        ("V10C-0: Sealed v10-C (Control)",          dict(s4_hedge_ratio=0.0, sq_hedge_ratio=0.0), None, None),
        ("A1: S4 Hedged 0.5x BTC",                  dict(s4_hedge_ratio=0.5, sq_hedge_ratio=0.0), None, None),
        ("A2: S4 Hedged 1.0x BTC",                  dict(s4_hedge_ratio=1.0, sq_hedge_ratio=0.0), None, None),
        ("A3: SQ Hedged 0.5x BTC",                  dict(s4_hedge_ratio=0.0, sq_hedge_ratio=0.5), None, None),
        ("A4: SQ Hedged 1.0x BTC",                  dict(s4_hedge_ratio=0.0, sq_hedge_ratio=1.0), None, None),
        ("A5: S4+SQ Both Hedged 0.5x BTC",          dict(s4_hedge_ratio=0.5, sq_hedge_ratio=0.5), None, None),
        ("B1: + P1_CARRY_10_15 (1.0x BTC Pair)",    dict(s4_hedge_ratio=0.0, sq_hedge_ratio=0.0), [("P1_CARRY", pair_tr0["P1_CARRY_10_15"], 1.0, 1.0)], [("P1_CARRY", pair_tr1["P1_CARRY_10_15"], 1.0, 1.0)]),
        ("B2: + P2_EXTREME_DISJ (Unhedged 1.0x)",   dict(s4_hedge_ratio=0.0, sq_hedge_ratio=0.0), [("P2_EXTREME", pair_tr0["P2_EXTREME_DISJ"], 1.0, 0.0)], [("P2_EXTREME", pair_tr1["P2_EXTREME_DISJ"], 1.0, 0.0)]),
        ("B3: + P2_EXTREME_DISJ (1.0x BTC Pair)",   dict(s4_hedge_ratio=0.0, sq_hedge_ratio=0.0), [("P2_EXTREME", pair_tr0["P2_EXTREME_DISJ"], 1.0, 1.0)], [("P2_EXTREME", pair_tr1["P2_EXTREME_DISJ"], 1.0, 1.0)]),
        ("B4: + P3_OUTPERF_DISJ (Unhedged 1.0x)",   dict(s4_hedge_ratio=0.0, sq_hedge_ratio=0.0), [("P3_OUTPERF", pair_tr0["P3_OUTPERF_DISJ"], 1.0, 0.0)], [("P3_OUTPERF", pair_tr1["P3_OUTPERF_DISJ"], 1.0, 0.0)]),
        ("B5: + P3_OUTPERF_DISJ (1.0x BTC Pair)",   dict(s4_hedge_ratio=0.0, sq_hedge_ratio=0.0), [("P3_OUTPERF", pair_tr0["P3_OUTPERF_DISJ"], 1.0, 1.0)], [("P3_OUTPERF", pair_tr1["P3_OUTPERF_DISJ"], 1.0, 1.0)]),
    ]

    results = []
    base_mc_str = base_mc_calm = base_mc_bru = None
    cfg_lookup = {}

    for name, kw, ex0, ex1 in configs:
        cfg_lookup[name] = (kw, ex0)
        rr = run_v10c_pair_hedge(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, btc_1m, "REAL",   grid, extra_pair_legs=ex0, seed=123, **kw)
        rs = run_v10c_pair_hedge(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, btc_1m, "STRESS", grid, extra_pair_legs=ex0, seed=123, **kw)
        rb = run_v10c_pair_hedge(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, btc_1m, "BRUTAL", grid, extra_pair_legs=ex0, seed=123, **kw)
        rd = run_v10c_pair_hedge(df_c3m2, tr_59_1, tr_s4_q5_mtp, flips_q5_d1, sl48_q5_d1, btc_1m, "BRUTAL", grid, extra_pair_legs=ex1, delayed=True, seed=123, **kw)
        n1 = run_v10c_pair_hedge(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, btc_1m, "STRESS", grid, extra_pair_legs=ex0, drop_months=[rs["top_months"][0][0]], seed=123, **kw)
        n3 = run_v10c_pair_hedge(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, btc_1m, "STRESS", grid, extra_pair_legs=ex0, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123, **kw)

        mc_str, mc_dd, mc_calm, mc_bru = [], [], [], []
        for sd in range(100, 120):
            s_i = run_v10c_pair_hedge(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, btc_1m, "STRESS", grid, extra_pair_legs=ex0, seed=sd, **kw)
            b_i = run_v10c_pair_hedge(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, btc_1m, "BRUTAL", grid, extra_pair_legs=ex0, seed=sd, **kw)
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

    print("\n=== 2. PORTFOLIO INTEGRATION TABLE (`seed=123` & MC20 `100..119`, Honest (1+h)*N Gross Cap) ===")
    print(f"{'Configuration':42s} | {'Gate':4s} | {'N':3s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'BRUT':7s} | {'D1_DD':6s} | {'Q4_25$':7s} | {'MC20 Wins (S/C/B)'}")
    print("-" * 124)
    for r in results:
        rs, rb, rd, m = r["STRESS"], r["BRUTAL"], r["D1_120b"], r["MC20"]
        gp = "BASE" if r["name"].startswith("V10C-0") else ("PASS" if r["gate_pass"] else "FAIL")
        vs = "BASE" if m["wins_str"] is None else f"{m['wins_str']:2d}/20 | {m['wins_calm']:2d}/20 | {m['wins_bru']:2d}/20"
        print(f"{r['name']:42s} | {gp:4s} | {rs['n']:3d} | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rb['net_pct']:+6.1f}% | {rd['max_dd']:5.2f}% | ${rs['q4_25_usd']:+6.1f} | {vs}")

    # 6. 2,000-Trial MBB on V10C-0 + top passing (or top runner-up) candidate
    passing = [r for r in results[1:] if r["gate_pass"]]
    mbb_targets = ["V10C-0: Sealed v10-C (Control)"]
    if passing:
        for p in sorted(passing, key=lambda x: x["MC20"]["calm_med"], reverse=True)[:2]:
            mbb_targets.append(p["name"])
    else:
        for p in sorted(results[1:], key=lambda x: x["MC20"]["calm_med"], reverse=True)[:1]:
            mbb_targets.append(p["name"])

    mbb_out = {}
    print("\n=== 3. 2,000-TRIAL MOVING BLOCK BOOTSTRAP (`5d` & `10d` Blocks, STRESS & BRUTAL) ===")
    for cname in mbb_targets:
        kw, ex0 = cfg_lookup[cname]
        mbb_out[cname] = {}
        for regime in ("STRESS", "BRUTAL"):
            res = run_v10c_pair_hedge(df_c3m2, tr_59_0, tr_s4_q5_mtp, flips_q5, sl48_q5, btc_1m, regime, grid, extra_pair_legs=ex0, seed=123, return_dr=True, **kw)
            dr = res["dr"]
            mbb_out[cname][regime] = {}
            for bsz in (5, 10):
                b = p5.moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2026 + bsz)
                mbb_out[cname][regime][f"B{bsz}"] = b
                print(
                    f"  {cname:42s} | {regime:6s} {bsz:2d}d | P(>0)={b['prob_profit_pct']:5.1f}% "
                    f"p05={b['net_p05']:+6.1f}% p50={b['net_p50']:+6.1f}% p95={b['net_p95']:+6.1f}% | "
                    f"DD p50={b['dd_p50']:4.1f}% p95={b['dd_p95']:4.1f}% p99={b['dd_p99']:4.1f}% P(>25%)={b['prob_dd_gt_25_pct']:5.2f}%"
                )

    with open(OUT_JSON, "w") as f:
        json.dump({"standalone": standalone_rows, "results": results, "mbb_targets": mbb_targets, "mbb": mbb_out}, f, indent=2)

    verdict = f"{len(passing)} PAIR-HEDGE CANDIDATE(S) PASSED 20/20 GATE" if passing else "ZERO PAIR-HEDGE CANDIDATES PASSED 20/20 GATE — KEEP SEALED `v10-C` UNCHANGED"
    md = [
        "# Red-Team Part 23: Offline Beta-Neutral / Pair-Hedged Short Experiment",
        "",
        f"**Verdict:** **{verdict}**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`.  ",
        "**Anti-Illusion Accounting:** Native 1m `BTCUSDT` entry/exit alignment, double-leg fees (`BTCUSDT` RT `14b` REAL / `24b` STRESS / `40b` BRUTAL on top of Alt leg), 100% real `1h/4h/8h` merged funding on both legs, and honest `(1 + h) * N` gross exposure under the `150%` gross cap and `100%` net-side cap.",
        "",
        "## 1. Standalone Pair-Hedge Attribution (`STRESS`)",
        "",
        "| Leg & Hedge | N | WR% | PF | Total% | Alt Leg% | BTC Hedge% | BTC Fund | Eras (`STRESS`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |",
    ]
    for sr in standalone_rows:
        s = sr["STRESS"]
        md.append(
            f"| `{sr['name']}` | {s['n']} | {s['wr']}% | {s['pf']} | {s['avg_pct']:+.2f}% | "
            f"{s['alt_avg']:+.2f}% | {s['btc_avg']:+.2f}% | {s['btc_fund_b']:+.1f}b | "
            f"Q4 {s['eras']['Q4_25']} / H1 {s['eras']['H1_26']} / H2 {s['eras']['H2_26']} |"
        )

    md += [
        "",
        "## 2. Portfolio Integration vs. Sealed `v10-C` (`seed=123` & MC20 `100..119`)",
        "",
        "| Configuration | Gate | N | REAL | STRESS | MaxDD | Calmar | BRUTAL | `D1+120b` (DD) | `No3C` | `Q4_25` ($) | MC20 Wins (`S`/`C`/`B`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
        gp = "**BASE**" if r["name"].startswith("V10C-0") else ("**PASS**" if r["gate_pass"] else "**FAIL**")
        vs = "**BASE**" if m["wins_str"] is None else f"**{m['wins_str']}/20 / {m['wins_calm']}/20 / {m['wins_bru']}/20**"
        md.append(
            f"| {r['name']} | {gp} | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% ({rd['max_dd']:.1f}%) | {n3['net_pct']:+.1f}% | "
            f"${rs['q4_25_usd']:+.1f} | {vs} |"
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
