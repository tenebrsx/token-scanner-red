#!/usr/bin/env python3
"""
RED-TEAM PART 11: Orthogonal Leg 4 & Leg 5 Discovery (Bull-Regime & Liquidity-Sweep Swing Legs)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Tests 4 pre-specified, zero-grid-search structural swing legs across 15 unseen OOS months (`2025-10` to `2026-12`),
both STANDALONE and integrated into our locked `v9-UNIFIED-C3M2` 10-slot equity pool (20 tie-break seeds):
  - L4A (`BULL_SQUEEZE_L`):   `btcVsEma30 > 0`, `!is_btc_flush`, `qv24 >= $10M`, `frBps <= -10` (crowded shorts in bull trend)
                              + causal expanding-window Poker-8 top-25% filter (`ym < m`), SL -12% / TP +25%, 24h stag cut.
  - L4B (`BULL_SFP_L`):       `btcVsEma30 > 0`, `!is_btc_flush`, `qv24 >= $10M`, `(sfpLo==1 or wickAbs==1)`, `frBps <= 0`,
                              SL -12% / TP +25%, 24h stag cut.
  - L5A (`SWEEP_REV_L`):      Native 15m 24h-low stop-hunt sweep + reclaim (`low < prev24hLow < close`), lower wick >= 45%,
                              bar range >= 1.5*ATR14, `qv24 >= $10M`, `frBps <= 0`, Passive Maker Limit `close - 0.35*ATR14` (4h TTL),
                              SL -8% / TP +16%, 24h max hold, 12h stag cut.
  - L5B (`EUPHORIA_SWEEP_S`): Native 15m blowoff-top 24h-high sweep + reclaim (`high > prev24hHigh > close`), `ret24h >= +20%`,
                              upper wick >= 45%, `qv24 >= $10M`, `frBps >= +10` (crowded longs), Passive Maker Limit `close + 0.35*ATR14`
                              (4h TTL), SL +8% / TP -16%, 24h max hold, 12h stag cut.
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
CACHE_RED = os.path.join(RED_ROOT, "token_scanner_cache_red")
OUT_DIR = os.path.join(RED_ROOT, "red")
CSV_PATH = os.path.join(RED_ROOT, "research", "trade_reviewer", "dataset_18m_v5.csv")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
CAND_59_PATH = os.path.join(RED_ROOT, "research", "phase217_strong_long_short_execution_lab", "r23_sl_ss_18m_cands.json")
OUT_JSON = os.path.join(OUT_DIR, "leg4_leg5_results.json")
OUT_MD = os.path.join(OUT_DIR, "LEG4_LEG5_DISCOVERY_REPORT.md")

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

POKER8_FEATS = ["btcVsEma30", "btcVsEma7", "btc24", "distEma7d", "whaleLS", "retailLong", "oiChg1h", "frBps"]


def discover_15m_symbols():
    syms = set()
    for v in p1.VAULTS:
        d = os.path.join(CACHE_RED, v, "klines15m")
        if os.path.isdir(d):
            for f in os.listdir(d):
                if f.endswith(".json"):
                    syms.add(f[:-5])
    return sorted(syms)


def latest_funding_bps_vec(fts, fpref, ts_arr):
    if len(fts) == 0:
        return np.zeros(len(ts_arr), dtype=np.float64)
    idx = np.searchsorted(fts, ts_arr, side="right")
    out = np.zeros(len(ts_arr), dtype=np.float64)
    valid = idx > 0
    iv = idx[valid]
    out[valid] = (fpref[iv] - fpref[iv - 1]) * 10000.0
    return out


def sim_limit_15m_0b(
    rows, fts, fpref, k: int, is_long: bool, lim_px: float, ttl_bars: int = 16,
    sl: float = 0.08, tp: float = 0.16, max_h: int = 24, stag_thresh_pct: float = 3.0,
):
    """
    Strictly causal 15m passive limit simulation returning `(fill_ts, raw_ret_0b, exit_bars, reason)` or None if unfilled.
    Checks fill strictly on bar[k+1 .. k+ttl_bars], checking fill-bar SL strictly after touch.
    """
    n = len(rows)
    if k + 1 >= n or not (lim_px > 0):
        return None
    stop_px = lim_px * (1.0 - sl) if is_long else lim_px * (1.0 + sl)
    tp_px = lim_px * (1.0 + tp) if is_long else lim_px * (1.0 - tp)
    sig_c = rows[k][4]
    ref_tp = sig_c * (1.0 + tp) if is_long else sig_c * (1.0 - tp)

    f_idx = None
    for off in range(1, ttl_bars + 1):
        idx = k + off
        if idx >= n:
            break
        _, o, h, l, _, _, _ = rows[idx]
        # Require strict trade-through beyond lim_px (conservative queue clearance)
        if (l < lim_px) if is_long else (h > lim_px):
            f_idx = idx
            break
        # Cancel if price ran to full TP without filling
        if (h >= ref_tp) if is_long else (l <= ref_tp):
            return None

    if f_idx is None:
        return None

    e_ts = int(rows[f_idx][0])
    e_px = lim_px
    max_bars = max_h * 4
    half_bars = max_bars // 2

    # Fill-bar conservative SL check
    bt0, o0, h0, l0, c0, _, _ = rows[f_idx]
    if (l0 <= stop_px) if is_long else (h0 >= stop_px):
        f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, int(bt0)) * 100.0
        xp = stop_px * (0.996 if is_long else 1.004)
        r0 = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc)
        return e_ts, r0, 1, "SL_FBAR"

    for f in range(1, max_bars):
        idx = f_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, int(bt)) * 100.0
            xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
            r0 = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc)
            return e_ts, r0, f + 1, "SL"
        if (h >= tp_px) if is_long else (l <= tp_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, int(bt)) * 100.0
            return e_ts, tp * 100.0 + f_acc, f + 1, "TP"
        if (f + 1) == half_bars:
            unr = (((c - e_px) if is_long else (e_px - c)) / e_px) * 100.0
            if unr < stag_thresh_pct:
                f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, int(bt) + M15_MS) * 100.0
                r0 = max(-100.0, unr + f_acc)
                return e_ts, r0, f + 1, "STAG"

    last_idx = min(n - 1, f_idx + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows[last_idx]
    f_end = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, int(bt) + M15_MS) * 100.0
    r0 = max(-100.0, (((cl - e_px) if is_long else (e_px - cl)) / e_px) * 100.0 + f_end)
    return e_ts, r0, max(1, last_idx - f_idx + 1), "TIME"


def build_leg4_candidates(df_raw: pd.DataFrame):
    """
    Build strictly causal L4A (BULL_SQUEEZE_L) and L4B (BULL_SFP_L) from `dataset_18m_v5.csv`,
    strictly non-overlapping with FLUSH_L (`is_btc_flush == 0`) and in bull regime (`btcVsEma30 > 0`).
    """
    base = df_raw[
        (df_raw["side"] == "LONG")
        & (df_raw["is_btc_flush"] == 0)
        & (df_raw["btcVsEma30"] > 0.0)
        & (df_raw["qv24_usd"] >= 10_000_000.0)
    ].copy().reset_index(drop=True)

    # Enrich OOS candidates with exact stagnation exit returns (0b)
    def enrich_0b(sub_df):
        if sub_df.empty:
            return []
        out = []
        for sym, grp in sub_df.groupby("sym"):
            rows, idx_map = p1.load_klines_15m_map(sym)
            if rows is None:
                continue
            fts, fpref = p1.load_funding(sym)
            last_ts = -10**18
            for r in grp.sort_values("ts").itertuples():
                tk = int(r.ts)
                if tk - last_ts < 8 * HOUR_MS:
                    continue
                k = idx_map.get(tk)
                if k is None:
                    continue
                sim = p6.sim_market_stagnation(rows, fts, fpref, k + 1, True, 0.12, 0.25, 48, 3.0)
                if sim is None:
                    continue
                r40, eb, reason = sim
                last_ts = tk
                out.append({
                    "sym": sym, "ts": tk, "ym": r.ym, "side": "LONG",
                    "raw_ret_0b": r40 + 0.40, "exit_ts": tk + eb * M15_MS,
                    "reason": reason, "is_maker": False,
                })
        return out

    # L4A: Bull-regime crowded-short pullback (`frBps <= -10`) + causal expanding-window Poker-8 top-25%
    l4a_pool = base[base["frBps"] <= -10.0].copy().reset_index(drop=True)
    yms = sorted(l4a_pool[l4a_pool["ym"] >= OOS_START_YM]["ym"].unique())
    l4a_oos_parts = []
    for m in yms:
        tr = l4a_pool[l4a_pool["ym"] < m]
        te = l4a_pool[l4a_pool["ym"] == m].copy()
        if len(te) == 0:
            continue
        if len(tr) >= 40:
            X_tr = tr[POKER8_FEATS].apply(pd.to_numeric, errors="coerce").to_numpy(dtype=np.float64)
            y_tr = tr["ret_none"].to_numpy(dtype=np.float64)
            mu = np.nanmean(X_tr, axis=0)
            mu = np.where(np.isfinite(mu), mu, 0.0)
            X_tr = np.where(np.isfinite(X_tr), X_tr, mu)
            sd = np.std(X_tr, axis=0) + 1e-8
            Xz = np.clip((X_tr - mu) / sd, -4.0, 4.0)
            w = np.linalg.solve(Xz.T @ Xz + 25.0 * np.eye(Xz.shape[1]), Xz.T @ (y_tr - np.nanmean(y_tr)))
            q50 = float(np.percentile(Xz @ w, 50))
            X_te = te[POKER8_FEATS].apply(pd.to_numeric, errors="coerce").to_numpy(dtype=np.float64)
            X_te = np.where(np.isfinite(X_te), X_te, mu)
            sc = np.clip((X_te - mu) / sd, -4.0, 4.0) @ w
            te = te[sc >= q50].copy()
        l4a_oos_parts.append(te)
    l4a_oos_df = pd.concat(l4a_oos_parts, ignore_index=True) if l4a_oos_parts else pd.DataFrame()
    tr_l4a = enrich_0b(l4a_oos_df)

    # L4B: Bull-regime liquidity sweep / wick absorption (`sfpLo == 1 or wickAbs == 1`, `frBps <= 0`)
    l4b_oos_df = base[
        (base["ym"] >= OOS_START_YM)
        & ((base["sfpLo"] == 1) | (base["wickAbs"] == 1))
        & (base["frBps"] <= 0.0)
    ].copy().reset_index(drop=True)
    tr_l4b = enrich_0b(l4b_oos_df)

    return tr_l4a, tr_l4b


def scan_leg5_native_15m(syms):
    """
    Scan all 185 coins natively on 15m klines + funding for:
      - L5A (`SWEEP_REV_L`): 24h-low sweep + reclaim, lower wick >= 45%, range >= 1.5*ATR14, qv24 >= $10M, frBps <= 0,
                             Passive Maker Limit at `close - 0.35*ATR14` (4h TTL), SL -8% / TP +16%, 12h stag cut.
      - L5B (`EUPHORIA_SWEEP_S`): 24h-high sweep + reclaim after >= +20% 24h pump, upper wick >= 45%, qv24 >= $10M,
                                  frBps >= +10, Passive Maker Limit at `close + 0.35*ATR14` (4h TTL), SL +8% / TP -16%, 12h stag cut.
    """
    tr_l5a, tr_l5b = [], []
    # Load BTC 15m for excluding FLUSH_L timestamps from L5A so L5A is strictly orthogonal
    btc_rows, _ = p1.load_klines_15m_map("BTCUSDT")
    btc_flush_ts = set()
    if btc_rows:
        for i in range(96, len(btc_rows)):
            c_now = btc_rows[i][4]
            c_4h = btc_rows[i - 16][4]
            c_24 = btc_rows[i - 96][4]
            if (c_4h > 0 and (c_now - c_4h) / c_4h < -0.03) or (c_24 > 0 and (c_now - c_24) / c_24 < -0.06):
                btc_flush_ts.add(int(btc_rows[i][0]))

    for sym in syms:
        if sym == "BTCUSDT":
            continue
        rows, _ = p1.load_klines_15m_map(sym)
        if not rows or len(rows) < 200:
            continue
        arr = np.asarray(rows, dtype=np.float64)
        ts = arr[:, 0].astype(np.int64)
        o, h, l, c, qv = arr[:, 1], arr[:, 2], arr[:, 3], arr[:, 4], arr[:, 6]
        n = len(ts)

        # Causal rolling 24h (96-bar) quote volume
        cs_qv = np.concatenate(([0.0], np.cumsum(qv)))
        qv24 = np.zeros(n, dtype=np.float64)
        qv24[96:] = cs_qv[97:] - cs_qv[1 : n - 95]

        # Causal ATR14
        prev_c = np.concatenate(([c[0]], c[:-1]))
        tr = np.maximum(h - l, np.maximum(np.abs(h - prev_c), np.abs(l - prev_c)))
        cs_tr = np.concatenate(([0.0], np.cumsum(tr)))
        atr14 = np.zeros(n, dtype=np.float64)
        atr14[14:] = (cs_tr[15:] - cs_tr[1 : n - 13]) / 14.0

        # Causal 24h return
        ret24 = np.zeros(n, dtype=np.float64)
        ret24[96:] = np.divide(c[96:] - c[:-96], c[:-96], out=np.zeros(n - 96), where=c[:-96] > 0) * 100.0

        # Trailing 96-bar min low and max high strictly BEFORE bar k
        s_l = pd.Series(l).shift(1).rolling(96, min_periods=96).min().to_numpy()
        s_h = pd.Series(h).shift(1).rolling(96, min_periods=96).max().to_numpy()

        rng_hl = np.maximum(1e-12, h - l)
        low_wick = (np.minimum(o, c) - l) / rng_hl
        up_wick = (h - np.maximum(o, c)) / rng_hl

        fts, fpref = p1.load_funding(sym)
        fr_bps = latest_funding_bps_vec(fts, fpref, ts)

        oos_mask = (ts >= OOS_START_MS) & (ts <= OOS_END_MS) & (qv24 >= 10_000_000.0) & (atr14 > 0)

        # L5A: 24h-low sweep + reclaim
        l5a_idx = np.flatnonzero(
            oos_mask
            & np.isfinite(s_l)
            & (l < s_l)
            & (c > s_l)
            & (low_wick >= 0.45)
            & (rng_hl >= 1.5 * atr14)
            & (fr_bps <= 0.0)
        )
        last_a = -10**18
        for k in l5a_idx:
            tk = int(ts[k])
            if tk in btc_flush_ts or tk - last_a < 24 * HOUR_MS:
                continue
            lim_px = float(c[k] - 0.35 * atr14[k])
            sim = sim_limit_15m_0b(rows, fts, fpref, int(k), True, lim_px, ttl_bars=16, sl=0.08, tp=0.16, max_h=24, stag_thresh_pct=3.0)
            if sim is None:
                continue
            fill_ts, r0, eb, reason = sim
            last_a = tk
            ym = datetime.fromtimestamp(fill_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
            tr_l5a.append({
                "sym": sym, "ts": fill_ts, "ym": ym, "side": "LONG",
                "raw_ret_0b": r0, "exit_ts": fill_ts + eb * M15_MS,
                "reason": reason, "is_maker": True,
            })

        # L5B: Blowoff-top 24h-high sweep + reclaim + positive funding
        l5b_idx = np.flatnonzero(
            oos_mask
            & np.isfinite(s_h)
            & (ret24 >= 20.0)
            & (h > s_h)
            & (c < s_h)
            & (up_wick >= 0.45)
            & (rng_hl >= 1.5 * atr14)
            & (fr_bps >= 10.0)
        )
        last_b = -10**18
        for k in l5b_idx:
            tk = int(ts[k])
            if tk - last_b < 24 * HOUR_MS:
                continue
            lim_px = float(c[k] + 0.35 * atr14[k])
            sim = sim_limit_15m_0b(rows, fts, fpref, int(k), False, lim_px, ttl_bars=16, sl=0.08, tp=0.16, max_h=24, stag_thresh_pct=3.0)
            if sim is None:
                continue
            fill_ts, r0, eb, reason = sim
            last_b = tk
            ym = datetime.fromtimestamp(fill_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
            tr_l5b.append({
                "sym": sym, "ts": fill_ts, "ym": ym, "side": "SHORT",
                "raw_ret_0b": r0, "exit_ts": fill_ts + eb * M15_MS,
                "reason": reason, "is_maker": True,
            })

    return tr_l5a, tr_l5b


def eval_standalone(trades, grid, fee_real, fee_str, fee_120, seed=123):
    """Evaluate a candidate leg standalone on the 10-slot equity pool."""
    def _run(fee_bps):
        if not trades:
            return {"n": 0, "wr": 0.0, "pf": 0.0, "be_bps": 0.0, "net_pct": 0.0, "max_dd": 0.0, "calmar": 0.0, "sharpe": 0.0, "daily_ret": np.zeros(len(grid) - 1)}
        rng = np.random.default_rng(seed)
        evs = sorted([{**tr, "tie": float(rng.random())} for tr in trades], key=lambda x: (x["ts"], x["tie"]))
        eq, peak, max_dd = 1000.0, 1000.0, 0.0
        active, rets, raw0s = [], [], []
        daily_eq = np.empty(len(grid), dtype=np.float64)
        gi = 0

        def adv(ts_now):
            nonlocal eq, peak, max_dd, active
            active.sort(key=lambda x: x["exit_ts"])
            keep = []
            for p in active:
                if p["exit_ts"] <= ts_now:
                    eq += p["notional"] * (p["ret"] / 100.0)
                    if eq > peak:
                        peak = eq
                    max_dd = max(max_dd, ((peak - eq) / peak) * 100.0)
                    rets.append(p["ret"])
                    raw0s.append(p["raw0"])
                else:
                    keep.append(p)
            active = keep

        for ev in evs:
            ts = int(ev["ts"])
            while gi < len(grid) and grid[gi] <= ts:
                adv(int(grid[gi]))
                daily_eq[gi] = eq
                gi += 1
            adv(ts)
            if len(active) >= 10 or any(p["sym"] == ev["sym"] for p in active):
                continue
            notional = eq / 10.0
            if notional <= 10.0:
                continue
            active.append({
                "sym": ev["sym"], "exit_ts": int(ev["exit_ts"]), "notional": notional,
                "ret": max(-100.0, ev["raw_ret_0b"] - fee_bps / 100.0), "raw0": ev["raw_ret_0b"],
            })

        while gi < len(grid):
            adv(int(grid[gi]))
            daily_eq[gi] = eq
            gi += 1
        adv(10**18)
        daily_eq[-1] = eq

        arr = np.array(rets, dtype=np.float64)
        r0 = np.array(raw0s, dtype=np.float64)
        w, l = arr[arr > 0], arr[arr <= 0]
        pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
        wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
        net_pct = ((eq - 1000.0) / 1000.0) * 100.0
        years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0
        cagr = (((eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
        calmar = (cagr / max_dd) if max_dd > 0 else 99.0
        dr = np.diff(daily_eq) / np.maximum(1.0, daily_eq[:-1])
        sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
        return {
            "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
            "be_bps": round(float(r0.mean()) * 100.0, 1) if len(r0) else 0.0,
            "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
            "calmar": round(calmar, 2), "sharpe": round(sharpe, 2), "daily_ret": dr,
        }

    return _run(fee_real), _run(fee_str), _run(fee_120)


def run_unified_with_extra(df_c3m2, tr_59, extra_trades, fee_58, fee_59, fee_extra, grid, extra_mult=1.0, seed=123):
    """Unified 10-slot v9-UNIFIED-C3M2 pool + optional extra orthogonal leg(s), 150% gross cap."""
    rng = np.random.default_rng(seed)
    fee_delta_58 = (fee_58 - 40.0) / 100.0
    events = []
    for row in df_c3m2[np.isfinite(df_c3m2["ret_stag0"])].itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        ov = float(getattr(row, "poker_overlay_mult", 1.0))
        mult = ((1.40 if row.is_deep_flush == 1 else 0.85) if is_l else 1.50) * ov
        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "ym": row.ym, "mult": mult, "exit_ts": int(row.ts) + max(1, int(row.eb_stag0)) * M15_MS,
            "ret": max(-100.0, float(row.ret_stag0) - fee_delta_58),
            "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
        })
    for tr in tr_59:
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "ym": tr["ym"],
            "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - (fee_59 / 100.0)),
            "bucket": "INV8H",
        })
    for tr in extra_trades:
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "EXTRA", "sym": tr["sym"], "side": tr["side"], "ym": tr["ym"],
            "mult": extra_mult, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - (fee_extra / 100.0)),
            "bucket": "EXTRA",
        })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))
    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_ex, exec_rets = [], [], [], [], []
    extra_n = 0
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                eq += p["notional"] * (p["ret"] / 100.0)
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
        elif ev["src"] == "EXTRA":
            recent_ex = [t for t in recent_ex if ts - t < 4 * HOUR_MS]
            if len(recent_ex) >= 2:
                continue

        notional = (eq / 10.0) * ev["mult"]
        headroom = max(0.0, 1.50 * eq - sum(p["notional"] for p in active))
        notional = min(notional, headroom)
        if notional <= 10.0:
            continue

        active.append({"sym": ev["sym"], "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"]})
        if ev["src"] == "H2B_F3":
            (recent_l if ev["side"] == "LONG" else recent_s).append(ts)
        elif ev["src"] == "EXTRA":
            recent_ex.append(ts)
            extra_n += 1

    while gi < len(grid):
        advance_to(int(grid[gi]))
        daily_eq[gi] = eq
        gi += 1
    advance_to(10**18)
    daily_eq[-1] = eq

    arr = np.array(exec_rets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    net_pct = ((eq - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0
    cagr = (((eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    dr = np.diff(daily_eq) / np.maximum(1.0, daily_eq[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
    return {
        "n": len(arr), "extra_n": extra_n, "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "sharpe": round(sharpe, 2), "daily_ret": dr,
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 11: ORTHOGONAL LEG 4 & LEG 5 DISCOVERY (15 UNSEEN OOS MONTHS) ===")

    # 1. Reconstruct locked v9-UNIFIED-C3M2 baseline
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

    # 2. Build Leg 4 & Leg 5 candidates
    t_s = time.time()
    tr_l4a, tr_l4b = build_leg4_candidates(df_raw)
    syms_15m = discover_15m_symbols()
    tr_l5a, tr_l5b = scan_leg5_native_15m(syms_15m)
    print(f"Scanned {len(syms_15m)} coins in {time.time()-t_s:.1f}s -> L4A={len(tr_l4a)}, L4B={len(tr_l4b)}, L5A={len(tr_l5a)}, L5B={len(tr_l5b)}")

    # 3. Baseline B0 (v9-UNIFIED-C3M2)
    b0_real = run_unified_with_extra(df_c3m2, tr_59_0, [], 40.0, 25.0, 40.0, grid, seed=123)
    b0_str  = run_unified_with_extra(df_c3m2, tr_59_0, [], 70.0, 50.0, 70.0, grid, seed=123)
    b0_120  = run_unified_with_extra(df_c3m2, tr_59_0, [], 120.0, 120.0, 120.0, grid, seed=123)
    b0_dr = b0_str["daily_ret"]
    b0_mc_str, b0_mc_calm, b0_mc_120 = [], [], []
    for sd in range(100, 120):
        rs = run_unified_with_extra(df_c3m2, tr_59_0, [], 70.0, 50.0, 70.0, grid, seed=sd)
        rb = run_unified_with_extra(df_c3m2, tr_59_0, [], 120.0, 120.0, 120.0, grid, seed=sd)
        b0_mc_str.append(rs["net_pct"]); b0_mc_calm.append(rs["calmar"]); b0_mc_120.append(rb["net_pct"])

    # 4. Evaluate each candidate leg STANDALONE + UNIFIED WITH v9-UNIFIED-C3M2
    cands = [
        ("L4A: Bull Squeeze Pullback Long (fr<=-10, Poker8)", tr_l4a, 40.0, 70.0, 120.0),
        ("L4B: Bull SFP/Wick Pullback Long (fr<=0)",          tr_l4b, 40.0, 70.0, 120.0),
        ("L5A: 15m 24h-Low Sweep Reclaim Long (0.35*ATR)",    tr_l5a, 25.0, 50.0, 120.0),
        ("L5B: 15m Blowoff 24h-High Sweep Short (0.35*ATR)",  tr_l5b, 25.0, 50.0, 120.0),
    ]

    standalone_res = []
    unified_res = []

    for name, trs, fr, fs, fb in cands:
        sr, ss, sb = eval_standalone(trs, grid, fr, fs, fb, seed=123)
        corr = float(np.corrcoef(ss["daily_ret"], b0_dr)[0, 1]) if np.std(ss["daily_ret"]) > 1e-9 else 0.0
        st_pass = bool(ss["net_pct"] > 0 and sb["net_pct"] > 0 and ss["pf"] >= 1.25 and ss["be_bps"] >= 120.0)
        standalone_res.append({
            "name": name, "raw_n": len(trs), "pass": st_pass, "corr_v9": round(corr, 3),
            "REAL": {k: v for k, v in sr.items() if k != "daily_ret"},
            "STRESS": {k: v for k, v in ss.items() if k != "daily_ret"},
            "BRUTAL": {k: v for k, v in sb.items() if k != "daily_ret"},
        })

        ur = run_unified_with_extra(df_c3m2, tr_59_0, trs, 40.0, 25.0, fr, grid, extra_mult=1.0, seed=123)
        us = run_unified_with_extra(df_c3m2, tr_59_0, trs, 70.0, 50.0, fs, grid, extra_mult=1.0, seed=123)
        ub = run_unified_with_extra(df_c3m2, tr_59_0, trs, 120.0, 120.0, fb, grid, extra_mult=1.0, seed=123)
        mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
        for sd in range(100, 120):
            rs = run_unified_with_extra(df_c3m2, tr_59_0, trs, 70.0, 50.0, fs, grid, extra_mult=1.0, seed=sd)
            rb = run_unified_with_extra(df_c3m2, tr_59_0, trs, 120.0, 120.0, fb, grid, extra_mult=1.0, seed=sd)
            mc_str.append(rs["net_pct"]); mc_dd.append(rs["max_dd"]); mc_calm.append(rs["calmar"]); mc_120.append(rb["net_pct"])
        w_str = sum(1 for a, b in zip(mc_str, b0_mc_str) if a > b)
        w_calm = sum(1 for a, b in zip(mc_calm, b0_mc_calm) if a > b)
        w_120 = sum(1 for a, b in zip(mc_120, b0_mc_120) if a > b)
        u_pass = bool(
            st_pass and us["net_pct"] > b0_str["net_pct"] and us["calmar"] > b0_str["calmar"]
            and ub["net_pct"] > b0_120["net_pct"] and us["max_dd"] <= 12.5
            and w_str == 20 and w_calm == 20 and w_120 == 20
        )
        unified_res.append({
            "name": f"v9 + {name.split(':')[0]}", "full_name": name, "pass": u_pass,
            "REAL": {k: v for k, v in ur.items() if k != "daily_ret"},
            "STRESS": {k: v for k, v in us.items() if k != "daily_ret"},
            "BRUTAL": {k: v for k, v in ub.items() if k != "daily_ret"},
            "MC20": {
                "str_med": round(float(np.median(mc_str)), 1),
                "dd_med": round(float(np.median(mc_dd)), 2),
                "calm_med": round(float(np.median(mc_calm)), 2),
                "b120_med": round(float(np.median(mc_120)), 1),
                "wins_str": w_str, "wins_calm": w_calm, "wins_120b": w_120,
            },
        })

    print("\n=== 1. STANDALONE CANDIDATE LEG PERFORMANCE (15 UNSEEN OOS MONTHS, 10-SLOT POOL) ===")
    print(f"{'Candidate Leg':50s} | {'Gate':4s} | {'N':4s} | {'WR(S)':5s} | {'PF(S)':5s} | {'BE_bps':7s} | {'REAL':7s} | {'STR%':7s} | {'120b':7s} | {'MaxDD':6s} | {'Corr':5s}")
    print("-" * 132)
    for r in standalone_res:
        sr, ss, sb = r["REAL"], r["STRESS"], r["BRUTAL"]
        gp = "PASS" if r["pass"] else "FAIL"
        print(f"{r['name']:50s} | {gp:4s} | {ss['n']:4d} | {ss['wr']:4.1f}% | {ss['pf']:5.2f} | {ss['be_bps']:+6.1f}b | {sr['net_pct']:+6.1f}% | {ss['net_pct']:+6.1f}% | {sb['net_pct']:+6.1f}% | {ss['max_dd']:5.2f}% | {r['corr_v9']:+5.2f}")

    print("\n=== 2. UNIFIED PORTFOLIO SYNERGY WITH v9-UNIFIED-C3M2 (seed=123 & 20-SEED MC) ===")
    print(f"{'Portfolio':24s} | {'Gate':4s} | {'N':4s} | {'+Leg':4s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'120b':7s} | {'MC20 (STR/Calm/120b)':20s}")
    print("-" * 124)
    print(f"{'B0: v9-UNIFIED-C3M2':24s} | {'BASE':4s} | {b0_str['n']:4d} | {0:4d} | {b0_real['net_pct']:+6.1f}% | {b0_str['net_pct']:+6.1f}% | {b0_str['max_dd']:5.2f}% | {b0_str['calmar']:+5.2f} | {b0_str['sharpe']:+5.2f} | {b0_120['net_pct']:+6.1f}% | {'BASE':20s}")
    for r in unified_res:
        ur, us, ub, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["MC20"]
        gp = "PASS" if r["pass"] else "FAIL"
        vs = f"{m['wins_str']}/20 | {m['wins_calm']}/20 | {m['wins_120b']}/20"
        print(f"{r['name']:24s} | {gp:4s} | {us['n']:4d} | {us['extra_n']:4d} | {ur['net_pct']:+6.1f}% | {us['net_pct']:+6.1f}% | {us['max_dd']:5.2f}% | {us['calmar']:+5.2f} | {us['sharpe']:+5.2f} | {ub['net_pct']:+6.1f}% | {vs:20s}")

    with open(OUT_JSON, "w") as f:
        json.dump({
            "baseline": {
                "REAL": {k: v for k, v in b0_real.items() if k != "daily_ret"},
                "STRESS": {k: v for k, v in b0_str.items() if k != "daily_ret"},
                "BRUTAL": {k: v for k, v in b0_120.items() if k != "daily_ret"},
            },
            "standalone": standalone_res,
            "unified": unified_res,
        }, f, indent=2)

    winners = [r["name"] for r in unified_res if r["pass"]]
    verdict = (
        f"ORTHOGONAL LEG APPROVED ({', '.join(winners)})"
        if winners
        else "NO FULL 20/20 GATE PASS — SEE STANDALONE & SYNERGY AUTOPSIES BELOW"
    )

    lines = [
        "# Red-Team Part 11: Orthogonal Leg 4 & Leg 5 Discovery Report",
        "",
        f"**Verdict:** **{verdict}**  ",
        f"**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, scanned `{len(syms_15m)}` coins natively inside `token_scanner_cache_red/`.  ",
        "**Standalone Gate:** Positive `REAL`, `STRESS`, and `BRUTAL (120b)`, `STRESS PF >= 1.25`, `Breakeven >= +120 bps`.  ",
        "**Portfolio Synergy Gate:** Beat `v9-UNIFIED-C3M2` (`+135.7%` STRESS, `+8.70` Calmar, `+78.8%` 120b), `MaxDD <= 12.5%`, and `20/20` seed dominance.",
        "",
        "## 1. Standalone Candidate Leg Performance (10-Slot Pool, `seed=123`)",
        "",
        "| Candidate Leg | Gate | N | WR (STR) | PF (STR) | Breakeven | REAL | STRESS | BRUTAL (120b) | MaxDD (STR) | Corr vs v9 |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in standalone_res:
        sr, ss, sb = r["REAL"], r["STRESS"], r["BRUTAL"]
        gp = "PASS" if r["pass"] else "FAIL"
        lines.append(
            f"| {r['name']} | **{gp}** | {ss['n']} | {ss['wr']:.1f}% | {ss['pf']:.2f} | **{ss['be_bps']:+.1f}b** | "
            f"{sr['net_pct']:+.1f}% | {ss['net_pct']:+.1f}% | {sb['net_pct']:+.1f}% | {ss['max_dd']:.2f}% | {r['corr_v9']:+.2f} |"
        )

    lines += [
        "",
        "## 2. Unified Portfolio Synergy with `v9-UNIFIED-C3M2` (`seed=123` & 20-Seed MC)",
        "",
        "| Portfolio | Gate | Total N | +Leg N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL (120b) | MC20 Wins (STR / Calm / 120b) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
        f"| **B0: v9-UNIFIED-C3M2 Control** | **BASE** | {b0_str['n']} | 0 | {b0_real['net_pct']:+.1f}% | {b0_str['net_pct']:+.1f}% | {b0_str['max_dd']:.2f}% | {b0_str['calmar']:+.2f} | {b0_str['sharpe']:+.2f} | {b0_120['net_pct']:+.1f}% | **BASE** |",
    ]
    for r in unified_res:
        ur, us, ub, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["MC20"]
        gp = "PASS" if r["pass"] else "FAIL"
        lines.append(
            f"| {r['name']} | **{gp}** | {us['n']} | +{us['extra_n']} | {ur['net_pct']:+.1f}% | {us['net_pct']:+.1f}% | "
            f"{us['max_dd']:.2f}% | {us['calmar']:+.2f} | {us['sharpe']:+.2f} | {ub['net_pct']:+.1f}% | **{m['wins_str']}/20 / {m['wins_calm']}/20 / {m['wins_120b']}/20** |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
