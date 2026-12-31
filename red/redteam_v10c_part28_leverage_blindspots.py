#!/usr/bin/env python3
"""
RED-TEAM PART 28: Dynamic Leverage & Margin Engine + Blind Spot #2 (Wave Beta-Clustering & Queue-Miss Stress)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/` ONLY.
Zero lookahead leakage (`ym < m`), native `1M-Q5` (`>= 5 bps`), `TP-Q5`, real `1h/4h/8h` funding.
Never touches frozen `red/v10UnifiedEngine.js` or starts any server.

Anchors:
  - `MI-1` (`1.00x` base slot, `N100/G150`): `+332.5%` STRESS, `8.33%` MaxDD, `+28.55` Calmar
  - `F4-B` (`1.25x` base slot, `N100/G150`): `+496.6%` STRESS, `10.04%` MaxDD, `+34.01` Calmar

Evaluates:
  1. Cross-margin maintenance buffer (`MMR = 2.5%`) & zero intra-minute wick liquidation tolerance
     (modeling worst-case simultaneous same-side stop/wick excursion).
  2. Blind Spot #2: Causal per-wave (`2h` rolling window) cross-leg LONG clustering cap (`<= 3` or `<= 2`
     entries across `FLUSH_L`, `INV8H`, `SL48_LIM`, `FLIPS_INV8H` combined).
  3. Dynamic Leverage & Margin Architectures (`L1`..`L6`):
     - `L1-WAVE3`: `F4-B` (`1.25x`) + 2h Wave Cap `<= 3` Longs
     - `L1-WAVE2`: `F4-B` (`1.25x`) + 2h Wave Cap `<= 2` Longs
     - `L2-HOUSE`: House-Money / Rolling Profit-Buffer Scaling (`1.20x` base -> `1.50x` on profit cushion, `N100/G160`)
     - `L3-CORR-EXP`: `1.40x` Base + Wave-3 Cap + Cross-Side Offset Gross Expansion (`N100/G180`)
     - `L4-PERLEG`: Per-Leg Risk-Parity Margin Allocation (`1.35x` high-PF legs / `1.15x` lower-PF legs, `N100/G160`, Wave-3)
     - `L5-VOLTARGET`: Causal BTC 14d Realized-Vol Targeted Leverage (`1.35x * clip(med_vol/vol, 0.75, 1.35)`, `N100/G160`, Wave-3)
     - `L6-HYBRID`: `1.35x` Base + Wave-3 Cap + Cross-Side Offset (`N100/G180`) + House-Money Cushion (`-> 1.50x`)
  4. 20-Seed Queue-Priority Stress (`20%` & `35%` random missed maker fills) on `F4-B` + top Part 28 candidates.
  5. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` blocks, STRESS `P(DD > 25%) < 1.0%` gate).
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
OUT_JSON = os.path.join(OUT_DIR, "v10c_part28_leverage_blindspots_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_PART28_LEVERAGE_BLINDSPOTS_REPORT.md")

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
p25 = SourceFileLoader("p25", os.path.join(OUT_DIR, "redteam_v10c_part25_ml_max.py")).load_module()

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT

# Conservative per-leg stop + wick shock assumption for simultaneous cross-margin liquidation stress
LEG_WORST_WICK_LOSS = {
    "FLUSH_L": 0.14,      # 12% SL + 2% wick slip
    "SQ_BLEED": 0.10,     # 8% SL + 2% wick slip
    "INV8H": 0.12,        # 10% SL + 2% wick slip
    "EUPHORIA_S4": 0.12,  # 10% SL + 2% wick slip
    "SL48_LIM": 0.14,     # 12% SL + 2% wick slip
    "FLIPS_INV8H": 0.12,  # 10% SL + 2% wick slip
}


def build_btc_realized_vol_series():
    """Strictly causal 14-day realized BTC volatility (annualized %) from 15m BTCUSDT bars."""
    rows, _ = p1.load_klines_15m_map("BTCUSDT")
    arr = np.asarray(rows, dtype=np.float64)
    ts = arr[:, 0].astype(np.int64)
    c = arr[:, 4]
    # Sample hourly closes (every 4 bars) for clean 14d = 336h rolling realized vol
    ts_h = ts[::4]
    c_h = c[::4]
    r_h = np.zeros(len(c_h), dtype=np.float64)
    r_h[1:] = np.log(np.maximum(1e-9, c_h[1:]) / np.maximum(1e-9, c_h[:-1]))
    vol_14d = np.full(len(c_h), np.nan, dtype=np.float64)
    win = 336  # 14d * 24h
    for i in range(win, len(c_h)):
        vol_14d[i] = float(np.std(r_h[i - win + 1 : i + 1])) * math.sqrt(24.0 * 365.0) * 100.0
    # Causal median vol from pre-OOS (2025-07..2025-09) so target vol has zero OOS lookahead
    pre_mask = (ts_h < OOS_START_MS) & np.isfinite(vol_14d)
    target_vol = float(np.median(vol_14d[pre_mask])) if np.any(pre_mask) else 45.0
    return ts_h, vol_14d, target_vol


def run_leverage_sim(
    events_base,
    grid: np.ndarray,
    *,
    mult_map: dict,
    base_scale: float = 1.0,
    per_leg_scale: dict = None,
    net_cap: float = 1.00,
    gross_cap: float = 1.50,
    wave_long_cap: int = None,
    wave_window_h: int = 2,
    house_money_cfg: dict = None,
    vol_target_ctx=None,
    queue_miss_prob: float = 0.0,
    queue_miss_regime: str = "STRESS",
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
    return_dr: bool = False,
):
    """
    Exact sealed `v10-C` 6-leg simulator upgraded with:
      - Cross-margin maintenance ratio (`MMR = 2.5%`) & simultaneous same-side wick-shock liquidation audit
      - Causal per-wave (`wave_window_h`) cross-leg LONG clustering cap (Blind Spot #2)
      - House-money profit-buffer dynamic leverage & causal BTC vol-targeting
      - Optional real-world Maker Queue-Priority Miss stress (`queue_miss_prob` in {0.0, 0.20, 0.35})
    """
    rng = np.random.default_rng(seed)
    q_rng = np.random.default_rng(seed + 9001)
    fees = FEE_SCHED[queue_miss_regime]
    ex1_pen_pct = (fees["taker"] - fees["maker"]) / 100.0
    mtp_pen_pct = MAKER_TP_SAVING_PCT[queue_miss_regime]

    events = []
    for e in events_base:
        if drop_months and e["ym"] in drop_months:
            continue
        if drop_coins and e["sym"] in drop_coins:
            continue
        ret = e["ret"]
        # Real-world queue-miss simulation (Part 24 exact methodology)
        if queue_miss_prob > 0.0:
            if e["bucket"] in ("INV8H", "EUPHORIA_S4", "SL48_LIM", "FLIPS_INV8H"):
                # Passive limit entry missed due to queue ahead of us
                if float(q_rng.random()) < queue_miss_prob:
                    continue
            else:
                # EX1 maker entry misses -> taker fallback
                if float(q_rng.random()) < queue_miss_prob:
                    ret = max(-100.0, ret - ex1_pen_pct)
            # Maker TP-Q5 misses -> taker exit penalty on winning TP trades
            if ret >= 12.0 and float(q_rng.random()) < queue_miss_prob:
                ret = max(-100.0, ret - mtp_pen_pct)

        ov = mult_map.get(e["key"], 1.0)
        leg_s = per_leg_scale.get(e["bucket"], 1.0) if per_leg_scale else 1.0
        events.append({
            "ts": e["ts"], "exit_ts": e["exit_ts"], "prio": e["prio"],
            "tie": float(rng.random()), "src": e["src"], "sym": e["sym"],
            "side": e["side"], "dir": e["dir"], "ym": e["ym"],
            "bucket": e["bucket"], "mult": e["base_mult"] * ov * base_scale * leg_s, "ret": ret,
        })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, recent_extra = [], [], [], [], {}
    recent_wave_longs = []
    exec_rets = []
    m_pnl, c_pnl = {}, {}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gross_samples = []
    peak_gross_pct = 0.0
    peak_net_pct = 0.0
    min_margin_buffer_pct = 100.0
    wick_liquidations = 0
    wave_blocks = 0
    gi = 0

    def check_margin_health():
        nonlocal peak_gross_pct, peak_net_pct, min_margin_buffer_pct, wick_liquidations
        if eq <= 0 or not active:
            return
        l_not = sum(p["notional"] for p in active if p["dir"] == "LONG")
        s_not = sum(p["notional"] for p in active if p["dir"] == "SHORT")
        gross = l_not + s_not
        net_max = max(abs(l_not - s_not), 0.0)
        peak_gross_pct = max(peak_gross_pct, (gross / eq) * 100.0)
        peak_net_pct = max(peak_net_pct, (net_max / eq) * 100.0)

        # Conservative simultaneous same-side wick shock (every active position on dominant side hits SL+2% simultaneously)
        l_shock = sum(p["notional"] * LEG_WORST_WICK_LOSS[p["bucket"]] for p in active if p["dir"] == "LONG")
        s_shock = sum(p["notional"] * LEG_WORST_WICK_LOSS[p["bucket"]] for p in active if p["dir"] == "SHORT")
        worst_shock = max(l_shock, s_shock)
        mmr_req = 0.025 * gross  # 2.5% cross-margin maintenance requirement
        buf_pct = ((eq - worst_shock - mmr_req) / eq) * 100.0
        if buf_pct < min_margin_buffer_pct:
            min_margin_buffer_pct = buf_pct
        if (eq - worst_shock) <= mmr_req:
            wick_liquidations += 1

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
            gross_samples.append(sum(p["notional"] for p in active) / max(1.0, eq) * 100.0)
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

        # Blind Spot #2: Causal cross-leg LONG wave clustering cap
        if wave_long_cap is not None and ev["dir"] == "LONG":
            recent_wave_longs = [t for t in recent_wave_longs if ts - t < wave_window_h * HOUR_MS]
            if len(recent_wave_longs) >= wave_long_cap:
                wave_blocks += 1
                continue

        dyn_mult = 1.0
        # House-money / profit-buffer dynamic scaling (strictly causal)
        if house_money_cfg is not None:
            cur_dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
            gain_pct = ((eq - 1000.0) / 1000.0) * 100.0
            # Scale smoothly from low_scale (in DD >= 3%) to base_scale (neutral) to high_scale (on profit cushion & near highs)
            if cur_dd >= house_money_cfg["dd_cut"]:
                dyn_mult *= house_money_cfg["low_scale"]
            elif gain_pct >= house_money_cfg["cushion_pct"] and cur_dd < 1.5:
                dyn_mult *= house_money_cfg["high_scale"]
            else:
                dyn_mult *= house_money_cfg["mid_scale"]

        # Causal BTC 14d realized-vol targeting
        if vol_target_ctx is not None:
            ts_h, vol_14d, target_vol, lo_c, hi_c = vol_target_ctx
            vi = int(np.searchsorted(ts_h, ts - HOUR_MS, side="right")) - 1
            if vi >= 0 and np.isfinite(vol_14d[vi]) and vol_14d[vi] > 5.0:
                ratio = target_vol / float(vol_14d[vi])
                dyn_mult *= min(hi_c, max(lo_c, ratio))

        orig_notional = (eq / 10.0) * ev["mult"] * dyn_mult
        cur_long = sum(p["notional"] for p in active if p["dir"] == "LONG")
        cur_short = sum(p["notional"] for p in active if p["dir"] == "SHORT")
        gross_headroom = max(0.0, gross_cap * eq - (cur_long + cur_short))
        notional = min(orig_notional, gross_headroom)

        cur_net_same = (cur_long - cur_short) if ev["dir"] == "LONG" else (cur_short - cur_long)
        net_headroom = max(0.0, net_cap * eq - cur_net_same)
        if net_headroom <= 10.0:
            continue
        notional = min(notional, net_headroom)
        if notional <= 10.0:
            continue

        active.append({
            "sym": ev["sym"], "bucket": ev["bucket"], "dir": ev["dir"],
            "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"],
        })
        check_margin_health()
        if ev["dir"] == "LONG":
            recent_wave_longs.append(ts)
        if ev["src"] == "H2B_F3":
            (recent_l if ev["side"] == "LONG" else recent_s).append(ts)
        elif ev["src"] == "LEG4_S4":
            recent_s4.append(ts)
        elif ev["src"] not in ("SLOT59",):
            recent_extra.setdefault(ev["src"], []).append(ts)

    while gi < len(grid):
        advance_to(int(grid[gi]))
        daily_eq[gi] = eq
        gross_samples.append(sum(p["notional"] for p in active) / max(1.0, eq) * 100.0)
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
    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)

    out = {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "avg_gross_pct": round(float(np.mean(gross_samples)), 1) if gross_samples else 0.0,
        "peak_gross_pct": round(peak_gross_pct, 1),
        "peak_net_pct": round(peak_net_pct, 1),
        "min_margin_buf_pct": round(min_margin_buffer_pct, 1),
        "wick_liqs": wick_liquidations,
        "wave_blocks": wave_blocks,
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }
    if return_dr:
        out["dr"] = dr
    return out


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 28: DYNAMIC LEVERAGE & MARGIN ENGINE + BLIND SPOT #2 AUDIT ===", flush=True)

    # 1. Reconstruct exact sealed V10C-0 + MI-1 6-leg OOS event streams
    btc_ctx = p21.build_btc_context()
    btc_ts_h, btc_vol_14d, btc_target_vol = build_btc_realized_vol_series()
    print(f"Causal BTC 14d target realized vol (pre-OOS median): {btc_target_vol:.1f}%", flush=True)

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
    z_centered = np.zeros(len(df_c3m2), dtype=np.float64)
    for i, r in enumerate(df_c3m2.itertuples()):
        if r.side == "LONG":
            prev_vals = df_c3m2[(df_c3m2["side"] == "LONG") & (df_c3m2["ym"] < r.ym)]["poker_z_raw"].values
            zc = (raw_z[i] - float(np.median(prev_vals))) / (float(np.std(prev_vals)) + 1e-8) if len(prev_vals) >= 15 else 0.0
            z_centered[i] = zc
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(zc)
        else:
            z_centered[i] = raw_z[i]
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(raw_z[i])
    df_c3m2["poker_z_centered"] = z_centered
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

    ev_real = p25.build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "REAL")
    ev_str  = p25.build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "STRESS")
    ev_bru  = p25.build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "BRUTAL")
    ev_d1   = p25.build_master_oos_events(
        df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "BRUTAL",
        delayed=True, tr_59_1=tr_59_1, flips_q5_d1=flips_q5_d1, sl48_q5_d1=sl48_q5_d1
    )
    pre_rows = p25.build_pre_oos_training_rows(df_labeled, raw59, sym_cache, btc_ctx)
    ml_maps_p25, _ = p25.fit_walk_forward_models(ev_str, pre_rows)
    mi1_map = ml_maps_p25["MI-1"][0]

    # 2. Define Dynamic Leverage & Blind Spot #2 Configurations
    per_leg_rp = {
        "INV8H": 1.38, "SL48_LIM": 1.38, "FLUSH_L": 1.35,
        "SQ_BLEED": 1.30, "EUPHORIA_S4": 1.15, "FLIPS_INV8H": 1.15,
    }
    configs = [
        ("MI-1: Wide Poker-8 Kelly (1.00x, N100/G150)",
         dict(mult_map=mi1_map, base_scale=1.00, net_cap=1.00, gross_cap=1.50)),
        ("F4-B: MI-1 + 1.25x Base Slot (N100/G150)",
         dict(mult_map=mi1_map, base_scale=1.25, net_cap=1.00, gross_cap=1.50)),
        ("L1-WAVE3: F4-B + 2h Wave Cap <= 3 Longs",
         dict(mult_map=mi1_map, base_scale=1.25, net_cap=1.00, gross_cap=1.50, wave_long_cap=3, wave_window_h=2)),
        ("L1-WAVE2: F4-B + 2h Wave Cap <= 2 Longs",
         dict(mult_map=mi1_map, base_scale=1.25, net_cap=1.00, gross_cap=1.50, wave_long_cap=2, wave_window_h=2)),
        ("L2-HOUSE: House-Money (1.20->1.50x, N100/G160)",
         dict(mult_map=mi1_map, base_scale=1.00, net_cap=1.00, gross_cap=1.60,
              house_money_cfg=dict(dd_cut=3.0, low_scale=1.20, mid_scale=1.30, high_scale=1.50, cushion_pct=10.0))),
        ("L3-CORR-EXP: 1.40x + Wave-3 + N100/G180",
         dict(mult_map=mi1_map, base_scale=1.40, net_cap=1.00, gross_cap=1.80, wave_long_cap=3, wave_window_h=2)),
        ("L4-PERLEG: Risk-Parity Legs + Wave-3 (N100/G160)",
         dict(mult_map=mi1_map, base_scale=1.00, per_leg_scale=per_leg_rp, net_cap=1.00, gross_cap=1.60, wave_long_cap=3, wave_window_h=2)),
        ("L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3",
         dict(mult_map=mi1_map, base_scale=1.35, net_cap=1.00, gross_cap=1.60, wave_long_cap=3, wave_window_h=2,
              vol_target_ctx=(btc_ts_h, btc_vol_14d, btc_target_vol, 0.75, 1.35))),
        ("L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x)",
         dict(mult_map=mi1_map, base_scale=1.00, net_cap=1.00, gross_cap=1.80, wave_long_cap=3, wave_window_h=2,
              house_money_cfg=dict(dd_cut=3.0, low_scale=1.25, mid_scale=1.35, high_scale=1.50, cushion_pct=10.0))),
    ]

    results = []
    f4b_mc_str = f4b_mc_calm = f4b_mc_bru = None
    cfg_map = {}

    for name, kw in configs:
        cfg_map[name] = kw
        rr = run_leverage_sim(ev_real, grid, seed=123, **kw)
        rs = run_leverage_sim(ev_str,  grid, seed=123, **kw)
        rb = run_leverage_sim(ev_bru,  grid, seed=123, **kw)
        rd = run_leverage_sim(ev_d1,   grid, seed=123, **kw)
        n1 = run_leverage_sim(ev_str,  grid, drop_months=[rs["top_months"][0][0]], seed=123, **kw)
        n3 = run_leverage_sim(ev_str,  grid, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123, **kw)

        mc_str, mc_dd, mc_calm, mc_bru = [], [], [], []
        for sd in range(100, 120):
            s_i = run_leverage_sim(ev_str, grid, seed=sd, **kw)
            b_i = run_leverage_sim(ev_bru, grid, seed=sd, **kw)
            mc_str.append(s_i["net_pct"])
            mc_dd.append(s_i["max_dd"])
            mc_calm.append(s_i["calmar"])
            mc_bru.append(b_i["net_pct"])

        if name.startswith("F4-B:"):
            f4b_mc_str, f4b_mc_calm, f4b_mc_bru = mc_str, mc_calm, mc_bru
            wins = None
        elif name.startswith("MI-1:"):
            wins = None
        else:
            wins = [
                sum(1 for a, b in zip(mc_str, f4b_mc_str) if a > b),
                sum(1 for a, b in zip(mc_calm, f4b_mc_calm) if a > b),
                sum(1 for a, b in zip(mc_bru, f4b_mc_bru) if a > b),
            ]

        results.append({
            "name": name,
            "REAL": rr, "STRESS": rs, "BRUTAL": rb, "D1_120b": rd, "No1M": n1, "No3C": n3,
            "MC20": {
                "str_med": round(float(np.median(mc_str)), 1),
                "dd_med": round(float(np.median(mc_dd)), 2),
                "dd_max": round(float(np.max(mc_dd)), 2),
                "calm_med": round(float(np.median(mc_calm)), 2),
                "bru_med": round(float(np.median(mc_bru)), 1),
                "wins_vs_f4b": wins,
            },
        })

    print("\n=== PART 28 DYNAMIC LEVERAGE & CROSS-MARGIN MATRIX (`seed=123` & MC20 `100..119` vs `F4-B`) ===", flush=True)
    print(f"{'Configuration':51s} | {'N':3s} | {'PkGr':5s} | {'MinBuf':6s} | {'Liq':3s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'BRUT':7s} | {'D1+120':7s} | {'vs F4-B (S/C/B)'}", flush=True)
    print("-" * 142, flush=True)
    for r in results:
        rs, rb, rd, m = r["STRESS"], r["BRUTAL"], r["D1_120b"], r["MC20"]
        vs = "ANCHOR" if m["wins_vs_f4b"] is None else f"{m['wins_vs_f4b'][0]:2d}/{m['wins_vs_f4b'][1]:2d}/{m['wins_vs_f4b'][2]:2d}"
        print(
            f"{r['name']:51s} | {rs['n']:3d} | {rs['peak_gross_pct']:4.0f}% | {rs['min_margin_buf_pct']:5.1f}% | {rs['wick_liqs']:3d} | "
            f"{rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {vs}", flush=True
        )

    # 3. 2,000-Trial Moving Block Bootstrap on F4-B + all passing/frontier candidates
    mbb_targets = [
        "MI-1: Wide Poker-8 Kelly (1.00x, N100/G150)",
        "F4-B: MI-1 + 1.25x Base Slot (N100/G150)",
        "L2-HOUSE: House-Money (1.20->1.50x, N100/G160)",
        "L3-CORR-EXP: 1.40x + Wave-3 + N100/G180",
        "L4-PERLEG: Risk-Parity Legs + Wave-3 (N100/G160)",
        "L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3",
        "L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x)",
    ]

    mbb_out = {}
    print("\n=== 2,000-TRIAL MOVING BLOCK BOOTSTRAP (`5d` & `10d` Blocks, STRESS & BRUTAL) ===", flush=True)
    print(f"{'Candidate':51s} | {'Tier/Blk':10s} | {'P(>0)':6s} | {'p05 Net':8s} | {'p50 Net':8s} | {'p95 Net':8s} | {'p50 DD':6s} | {'p95 DD':6s} | {'p99 DD':6s} | {'P(DD>25)':8s}", flush=True)
    print("-" * 140, flush=True)
    for cname in mbb_targets:
        kw = cfg_map[cname]
        mbb_out[cname] = {}
        for regime, ev_set in [("STRESS", ev_str), ("BRUTAL", ev_bru)]:
            res = run_leverage_sim(ev_set, grid, seed=123, return_dr=True, **kw)
            dr = res["dr"]
            mbb_out[cname][regime] = {}
            for bsz in (5, 10):
                b = p5.moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2028 + bsz)
                mbb_out[cname][regime][f"B{bsz}"] = b
                print(
                    f"{cname:51s} | {regime:6s} {bsz:2d}d | {b['prob_profit_pct']:5.1f}% | "
                    f"{b['net_p05']:+7.1f}% | {b['net_p50']:+7.1f}% | {b['net_p95']:+7.1f}% | "
                    f"{b['dd_p50']:5.1f}% | {b['dd_p95']:5.1f}% | {b['dd_p99']:5.1f}% | {b['prob_dd_gt_25_pct']:7.2f}%", flush=True
                )

    # 4. Real-World Queue-Priority Stress (`20%` & `35%` Random Missed Maker Fills, 20 seeds)
    q_targets = [
        "F4-B: MI-1 + 1.25x Base Slot (N100/G150)",
        "L3-CORR-EXP: 1.40x + Wave-3 + N100/G180",
        "L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3",
        "L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x)",
    ]
    q_stress = {}
    print("\n=== BLIND SPOT #2: 20-SEED QUEUE-PRIORITY STRESS (`20%` & `35%` MISSED MAKER FILLS) ===", flush=True)
    print(f"{'Candidate':51s} | {'Miss%':5s} | {'STR Med':8s} | {'DD Med':7s} | {'Calm Med':8s} | {'BRUT Med':8s} | {'WickLiq':7s}", flush=True)
    print("-" * 112, flush=True)
    for cname in q_targets:
        kw = cfg_map[cname]
        q_stress[cname] = {}
        for mp in (0.20, 0.35):
            ms, md_l, mc, mb, liqs = [], [], [], [], 0
            for sd in range(100, 120):
                s_i = run_leverage_sim(ev_str, grid, seed=sd, queue_miss_prob=mp, queue_miss_regime="STRESS", **kw)
                b_i = run_leverage_sim(ev_bru, grid, seed=sd, queue_miss_prob=mp, queue_miss_regime="BRUTAL", **kw)
                ms.append(s_i["net_pct"]); md_l.append(s_i["max_dd"]); mc.append(s_i["calmar"]); mb.append(b_i["net_pct"])
                liqs += s_i["wick_liqs"]
            st = {
                "str_med": round(float(np.median(ms)), 1),
                "dd_med": round(float(np.median(md_l)), 2),
                "calm_med": round(float(np.median(mc)), 2),
                "bru_med": round(float(np.median(mb)), 1),
                "wick_liqs": liqs,
            }
            q_stress[cname][f"M{int(mp*100)}"] = st
            print(f"{cname:51s} | {int(mp*100):4d}% | {st['str_med']:+7.1f}% | {st['dd_med']:6.2f}% | {st['calm_med']:+8.2f} | {st['bru_med']:+7.1f}% | {liqs:7d}", flush=True)

    with open(OUT_JSON, "w") as f:
        json.dump({
            "btc_target_vol": round(btc_target_vol, 2),
            "results": results,
            "mbb": mbb_out,
            "queue_stress": q_stress,
        }, f, indent=2)

    # Write Markdown Report (Sections 1-4 auto-generated; Sections 5-6 appended after audit)
    md = [
        "# Red-Team Part 28: Dynamic Leverage & Margin Engine + Data Blind Spots #1 & #2 Audit",
        "",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native `1M-Q5` (`>= 5 bps`), `TP-Q5`, real `1h/4h/8h` funding, cross-margin `MMR = 2.5%` + worst-case simultaneous same-side wick-shock check (`SL + 2%`).  ",
        "**Anchors:** `MI-1` (`+332.5%` STRESS, `8.33%` MaxDD, `+28.55` Calmar) and `F4-B` (`MI-1 + 1.25x` base slot: `+496.6%` STRESS, `10.04%` MaxDD, `+34.01` Calmar).",
        "",
        "## 1. Dynamic Leverage & Cross-Margin Matrix (`seed=123` & MC20 `100..119` vs. `F4-B`)",
        "",
        "| Configuration | N | Peak Gross | Min Margin Buf | Wick Liqs | Wave Blks | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-3C` | vs `F4-B` (`S`/`C`/`B`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
        vs = "**ANCHOR**" if m["wins_vs_f4b"] is None else f"{m['wins_vs_f4b'][0]}/20 / {m['wins_vs_f4b'][1]}/20 / {m['wins_vs_f4b'][2]}/20"
        md.append(
            f"| {r['name']} | {rs['n']} | {rs['peak_gross_pct']:.0f}% | {rs['min_margin_buf_pct']:.1f}% | {rs['wick_liqs']} | {rs['wave_blocks']} | "
            f"{rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | {rs['calmar']:+.2f} | "
            f"{rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% | {vs} |"
        )

    md += [
        "",
        "## 2. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks, Gate: STRESS `P(DD > 25%) < 1.0%`)",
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

    md += [
        "",
        "## 3. Blind Spot #2: 20-Seed Queue-Priority Stress (`20%` & `35%` Random Missed Maker Fills)",
        "",
        "| Candidate | Queue Miss% | STRESS Med | MaxDD Med | Calmar Med | BRUTAL Med | Wick Liqs (20 Seeds) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for cname in q_targets:
        for mp_tag, mp_lbl in [("M20", "20%"), ("M35", "35%")]:
            st = q_stress[cname][mp_tag]
            md.append(
                f"| {cname} | {mp_lbl} | {st['str_med']:+.1f}% | {st['dd_med']:.2f}% | {st['calm_med']:+.2f} | {st['bru_med']:+.1f}% | {st['wick_liqs']} |"
            )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}", flush=True)


if __name__ == "__main__":
    main()
