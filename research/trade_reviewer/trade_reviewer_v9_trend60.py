#!/usr/bin/env python3
"""
Trade Reviewer v9 — Trend & Breakout Candidate Study for Slot #60 (`trade_reviewer_v9_trend60.py`)

Strict 15-Month Unseen OOS Window: 2025-10-01 to 2026-12-25 (Zero Lookahead Leakage)

Variants:
  T60-A : 72h (288b) Breakout + Chandelier ATR Trail — Market (btcVsEma30 > 0, vol > 2.0x 24h avg, 72h max hold)
  T60-B : 7d  (672b) Breakout + Chandelier ATR Trail — Market (btcVsEma30 > 0, vol > 2.0x 24h avg, 96h max hold)
  T60-C : 72h (288b) Breakout + -0.5*ATR Retest Limit (4-bar TTL, fill-bar SL check, adverse-selection audit)
  T60-D : Bi-Directional 72h Trend Breakout (Longs btcVsEma30 > 0 + Shorts btcVsEma30 < 0, 72h max hold)

Portfolio Synergy Check:
  Aligns exact UTC daily returns against #58 V7_SNIPER_SHADOW (`v8-UP10-SQ`) across the same 15 OOS months
  and evaluates 50/50 blended portfolio Calmar, Sharpe, MaxDD, and daily return correlation.
"""

import os
import re
import json
import math
import time
import glob
from datetime import datetime, timezone
import numpy as np
import pandas as pd

from trade_reviewer_v7 import (
    BASE_DIR,
    CSV_PATH,
    M15_MS,
    HOUR_MS,
    DAY_MS,
    walk_forward_longs_v6,
)

CACHE_DIR = "/Users/tenebrisx/token_scanner_cache"
FUND_DIR = os.path.join(CACHE_DIR, "mega_7y", "funding")
VAULTS = [
    "token_scanner_2025_h2",
    "token_scanner_2026_h1",
    "token_scanner_90d_oos",
    "token_scanner_90d",
]
REPORT_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT_V9_TREND60.md")

OOS_START_MS = int(datetime(2025, 10, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
OOS_END_MS = int(datetime(2026, 12, 25, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
M1_MS = 60_000

# Exact symbol exclusion list matching `src/backtest/shadowWalletResMom.js`
STABLES_EXCLUDED = {
    "BTCUSDT", "USDCUSDT", "BUSDUSDT", "TUSDUSDT", "FDUSDUSDT", "USDPUSDT",
    "EURUSDT", "DAIUSDT", "USTCUSDT", "PAXGUSDT", "XAUTUSDT", "BTCDOMUSDT", "DEFIUSDT",
}
NON_CRYPTO_EXACT = {
    "ANTHROPICUSDT", "OPENAIUSDT", "SPCXUSDT", "OURAUSDT", "SOXLUSDT", "SOXSUSDT", "TQQQUSDT", "SQQQUSDT",
    "KORUUSDT", "UVXYUSDT", "SNXXUSDT", "SKDDUSDT", "SKUUUSDT", "SMHUSDT", "SOXXUSDT", "DRAMUSDT", "EWJUSDT",
    "EWTUSDT", "EWYUSDT", "EWZUSDT", "EWZSUSDT", "EIDOUSDT", "NVDLUSDT", "TSLLUSDT", "AMDLUSDT", "MSTUUSDT",
    "MVLLUSDT", "KODEX200USDT", "GIGADEVUSDT", "ZHIPUUSDT", "ZHONGJIUSDT", "MINIMAXUSDT", "UNITREEUSDT",
    "MEITUANUSDT", "KUAISHOUUSDT", "TENCENTUSDT", "XIAOMIUSDT", "NAVERUSDT", "POPMARTUSDT", "SAMSUNGUSDT",
    "SAMSUNGEMUSDT", "HYUNDAIUSDT", "LGELECTRONICSUSDT", "SKHYNIXUSDT", "SKHYUSDT", "HANMIUSDT", "BABAUSDT",
    "PDDUSDT", "BIDUUSDT", "NIOUSDT", "BYDUSDT", "GMEUSDT", "AMCUSDT", "HOODUSDT", "RDDTUSDT", "PLTRUSDT",
    "MSTRUSDT", "COINUSDT", "MARAUSDT", "CLSKUSDT", "RIOTUSDT", "IRENUSDT", "SMCIUSDT", "AVGOUSDT", "ARMUSDT",
    "MRVLUSDT", "MUUSDT", "MUUUSDT", "INTCUSDT", "INTWUSDT", "AMDUSDT", "NVDAUSDT", "TSLAUSDT", "AAPLUSDT",
    "MSFTUSDT", "GOOGLUSDT", "AMZNUSDT", "METAUSDT", "NFLXUSDT", "CRWDUSDT", "PANWUSDT", "DDOGUSDT", "SNOWUSDT",
    "NETUSDT", "SHOPUSDT", "UBERUSDT", "ABNBUSDT", "PYPLUSDT", "SQUSDT", "SOFIUSDT", "JPMUSDT", "BACUSDT",
    "GSUSDT", "VUSDT", "MAUSDT", "BRKBUSDT", "LLYUSDT", "MRKUSDT", "PFEUSDT", "UNHUSDT", "JNJUSDT", "MRNAUSDT",
    "HIMSUSDT", "XOMUSDT", "CVXUSDT", "OXYUSDT", "DISUSDT", "COSTUSDT", "WMTUSDT", "MCDUSDT", "NKEUSDT",
    "KOUSDT", "PEPUSDT", "CATUSDT", "DELLUSDT", "CSCOUSDT", "IBMUSDT", "ORCLUSDT", "ADBEUSDT", "CRMUSDT",
    "NOWUSDT", "TEAMUSDT", "ASMLUSDT", "TSMUSDT", "QCOMUSDT", "TXNUSDT", "KLACUSDT", "LRCXUSDT", "AMATUSDT",
    "RIVNUSDT", "RKLBUSDT", "IONQUSDT", "OKLOUSDT", "ASTSUSDT", "SMRUSDT", "CEGUSDT", "VSTUSDT", "VRTUSDT",
    "CLUSDT", "BZUSDT", "USDBRLUSDT", "USOILUSDT", "UKOILUSDT", "WTIUSDT", "BRENTUSDT", "NATGASUSDT",
    "COPPERUSDT", "XAUUSDT", "XAGUSDT", "XPTUSDT", "XPDUSDT", "IWMUSDT", "QQQUSDT", "SPYUSDT", "TLTUSDT",
    "TBTUSDT", "TMFUSDT", "TZAUSDT", "GDXUSDT", "XBIUSDT", "XLEUSDT", "IGVUSDT", "USARUSDT", "IBITUSDT",
    "BITOUSDT", "BMNRUSDT", "CRCLUSDT", "CRWVUSDT", "APLDUSDT", "HUTUSDT", "URNMUSDT", "MPUSDT", "GLWUSDT", "GPROUSDT",
}
NON_CRYPTO_RE = re.compile(
    r"(STOCK|GOLD|SILVER|USOIL|UKOIL|BRENT|WTI|NATGAS|COPPER|PALLADIUM|PLATINUM|XAU|XAG|XPT|XPD|SPX500|NAS100|US30|QQQ|SPY|HK\d{3,4}|EUR|GBP|JPY|CHF|AUD|NZD|CAD|2L|2S|3L|3S)USDT$",
    re.IGNORECASE,
)


def is_excluded_symbol(sym: str) -> bool:
    s = re.sub(r"[^A-Z0-9]", "", sym.upper())
    if not s.endswith("USDT"):
        return True
    if s in STABLES_EXCLUDED or s in NON_CRYPTO_EXACT:
        return True
    if NON_CRYPTO_RE.search(s):
        return True
    return False


def load_klines_15m(sym: str):
    """Load, deduplicate, and sort 15m klines across all 4 vaults as NumPy arrays."""
    mp = {}
    for v in VAULTS:
        fp = os.path.join(CACHE_DIR, v, "klines15m", f"{sym}.json")
        if not os.path.exists(fp):
            continue
        try:
            with open(fp, "r") as f:
                arr = json.load(f)
        except Exception:
            continue
        if not isinstance(arr, list):
            continue
        for r in arr:
            t = int(r[0])
            c = float(r[4])
            if t > 0 and c > 0:
                o = float(r[1])
                h = float(r[2])
                l = float(r[3])
                vol = float(r[5]) if len(r) > 5 else 0.0
                qv = float(r[6]) if len(r) > 6 and r[6] is not None else vol * c
                mp[t] = (t, o, h, l, c, qv)
    if not mp:
        return None
    rows = [mp[k] for k in sorted(mp.keys())]
    n = len(rows)
    ts = np.empty(n, dtype=np.int64)
    op = np.empty(n, dtype=np.float64)
    hi = np.empty(n, dtype=np.float64)
    lo = np.empty(n, dtype=np.float64)
    cl = np.empty(n, dtype=np.float64)
    qv = np.empty(n, dtype=np.float64)
    for i, (t, o, h, l, c, q) in enumerate(rows):
        ts[i] = t
        op[i] = o
        hi[i] = h
        lo[i] = l
        cl[i] = c
        qv[i] = q
    return ts, op, hi, lo, cl, qv


def load_funding(sym: str):
    fp = os.path.join(FUND_DIR, f"{sym}.json")
    if not os.path.exists(fp):
        return np.empty(0, dtype=np.int64), np.zeros(1, dtype=np.float64)
    try:
        with open(fp, "r") as f:
            arr = json.load(f)
    except Exception:
        return np.empty(0, dtype=np.int64), np.zeros(1, dtype=np.float64)
    if not isinstance(arr, list):
        return np.empty(0, dtype=np.int64), np.zeros(1, dtype=np.float64)
    mp = {}
    for e in arr:
        if isinstance(e, list):
            t, r = int(e[0]), float(e[1])
        elif isinstance(e, dict):
            t, r = int(e.get("time", 0)), float(e.get("rate", 0.0))
        else:
            continue
        if t > 0 and math.isfinite(r):
            mp[round(t / M1_MS) * M1_MS] = r
    if not mp:
        return np.empty(0, dtype=np.int64), np.zeros(1, dtype=np.float64)
    ks = sorted(mp.keys())
    fts = np.array(ks, dtype=np.int64)
    pref = np.zeros(len(ks) + 1, dtype=np.float64)
    for i, k in enumerate(ks):
        pref[i + 1] = pref[i] + mp[k]
    return fts, pref


def funding_sum(fts, pref, start_ts: int, end_ts: int) -> float:
    if len(fts) == 0 or end_ts <= start_ts:
        return 0.0
    i0 = int(np.searchsorted(fts, start_ts, side="right"))
    i1 = int(np.searchsorted(fts, end_ts, side="right"))
    return float(pref[i1] - pref[i0])


def compute_atr14(hi: np.ndarray, lo: np.ndarray, cl: np.ndarray) -> np.ndarray:
    """Strictly causal 14-bar Wilder ATR."""
    n = len(cl)
    tr = np.empty(n, dtype=np.float64)
    tr[0] = hi[0] - lo[0]
    prev_c = cl[:-1]
    tr[1:] = np.maximum(
        hi[1:] - lo[1:],
        np.maximum(np.abs(hi[1:] - prev_c), np.abs(lo[1:] - prev_c)),
    )
    atr = np.zeros(n, dtype=np.float64)
    if n < 14:
        return atr
    val = float(tr[:14].mean())
    atr[13] = val
    alpha = 1.0 / 14.0
    for i in range(14, n):
        val = (1.0 - alpha) * val + alpha * tr[i]
        atr[i] = val
    return atr


def simulate_causal_chandelier(
    ts, op, hi, lo, cl, atr, fts, fpref,
    e_idx: int, is_long: bool, atr_sig: float, max_bars: int,
    entry_price_override: float = None,
    check_fill_bar_sl_only_after_fill: bool = False,
):
    """
    Strictly causal Chandelier ATR trailing stop simulation (zero intra-bar lookahead):
      - Initial SL = clamp(2.5 * atr_sig / entry_px, 6%, 12%)
      - On every bar t:
          1. Check frozen stop_px (from bar t-1 close, or initial SL on entry bar) against lo[t] (Long) or hi[t] (Short).
          2. ONLY AFTER bar t's SL check passes, update highest_high / lowest_low and ratchet stop_px using atr[t].
      - Returns gross_pct + funding_pct (before RT fee subtraction), exit_bar_offset, exit_reason, exit_ts.
    """
    n = len(cl)
    if e_idx >= n:
        return None
    entry_px = float(entry_price_override) if entry_price_override is not None else float(op[e_idx])
    if not (entry_px > 0):
        return None
    entry_ts = int(ts[e_idx])

    init_sl_frac = max(0.06, min(0.12, 2.5 * atr_sig / entry_px))
    stop_px = entry_px * (1.0 - init_sl_frac) if is_long else entry_px * (1.0 + init_sl_frac)
    highest_hi = entry_px
    lowest_lo = entry_px

    end_idx = min(n - 1, e_idx + max_bars - 1)
    for t in range(e_idx, end_idx + 1):
        # 1. Check active SL using stop_px frozen BEFORE bar t
        if is_long:
            if lo[t] <= stop_px:
                exit_px = stop_px if (t == e_idx and check_fill_bar_sl_only_after_fill) else min(stop_px, float(op[t]))
                gross_pct = ((exit_px - entry_px) / entry_px) * 100.0
                f_pct = -funding_sum(fts, fpref, entry_ts, int(ts[t])) * 100.0
                return gross_pct + f_pct, (t - e_idx + 1), "SL", int(ts[t]) + M15_MS
        else:
            if hi[t] >= stop_px:
                exit_px = stop_px if (t == e_idx and check_fill_bar_sl_only_after_fill) else max(stop_px, float(op[t]))
                gross_pct = ((entry_px - exit_px) / entry_px) * 100.0
                f_pct = funding_sum(fts, fpref, entry_ts, int(ts[t])) * 100.0
                return gross_pct + f_pct, (t - e_idx + 1), "SL", int(ts[t]) + M15_MS

        # 2. Bar t survived -> update high/low watermark and ratchet trailing stop for bar t+1
        bar_atr = float(atr[t]) if atr[t] > 0 else atr_sig
        if is_long:
            if hi[t] > highest_hi:
                highest_hi = float(hi[t])
            cand = highest_hi - 3.0 * bar_atr
            if cand > stop_px:
                stop_px = cand
        else:
            if lo[t] < lowest_lo:
                lowest_lo = float(lo[t])
            cand = lowest_lo + 3.0 * bar_atr
            if cand < stop_px:
                stop_px = cand

    # Max hold time exit at end_idx close
    exit_px = float(cl[end_idx])
    gross_pct = ((exit_px - entry_px) / entry_px) * 100.0 if is_long else ((entry_px - exit_px) / entry_px) * 100.0
    f_pct = (-1.0 if is_long else 1.0) * funding_sum(fts, fpref, entry_ts, int(ts[end_idx]) + M15_MS) * 100.0
    return gross_pct + f_pct, (end_idx - e_idx + 1), "TIME", int(ts[end_idx]) + M15_MS


def extract_all_t60_candidates():
    """Scan all non-excluded USDT perps across 2025-10 to 2026-12 and build T60-A/B/C/D candidate lists."""
    t0 = time.time()
    btc_data = load_klines_15m("BTCUSDT")
    assert btc_data is not None, "BTCUSDT 15m klines not found in cache"
    b_ts, _, _, _, b_cl, _ = btc_data
    a30 = 2.0 / (30.0 * 96.0 + 1.0)
    b_ema30 = np.empty_like(b_cl)
    b_ema30[0] = b_cl[0]
    for i in range(1, len(b_cl)):
        b_ema30[i] = a30 * b_cl[i] + (1.0 - a30) * b_ema30[i - 1]
    btc_vs_ema30_map = {int(b_ts[i]): float((b_cl[i] - b_ema30[i]) / b_ema30[i] * 100.0) for i in range(len(b_ts))}

    sym_set = set()
    for v in VAULTS:
        d = os.path.join(CACHE_DIR, v, "klines15m")
        if not os.path.isdir(d):
            continue
        for fp in glob.glob(os.path.join(d, "*.json")):
            s = os.path.basename(fp)[:-5]
            if not is_excluded_symbol(s):
                sym_set.add(s)
    syms = sorted(sym_set)

    cands_a = []
    cands_b = []
    cands_c = []
    cands_d = []
    t60c_audit = {"signals": 0, "filled": 0, "missed": 0, "filled_mkt_rets": [], "missed_mkt_rets": [], "filled_lim_rets": []}

    coins_scanned = 0
    for sym in syms:
        data = load_klines_15m(sym)
        if data is None:
            continue
        ts, op, hi, lo, cl, qv = data
        n = len(cl)
        if n < 300:
            continue
        coins_scanned += 1

        fts, fpref = load_funding(sym)
        atr = compute_atr14(hi, lo, cl)

        # Rolling 24h (96-bar) quote volume prefix sum
        qv_pref = np.zeros(n + 1, dtype=np.float64)
        qv_pref[1:] = np.cumsum(qv)

        # Strictly causal rolling 72h (288-bar) & 7d (672-bar) previous highs/lows using pandas rolling shifted by 1
        s_hi = pd.Series(hi)
        s_lo = pd.Series(lo)
        hi_72h = s_hi.rolling(288, min_periods=288).max().shift(1).to_numpy()
        lo_72h = s_lo.rolling(288, min_periods=288).min().shift(1).to_numpy()
        hi_7d = s_hi.rolling(672, min_periods=672).max().shift(1).to_numpy()

        # Vectorized pre-filter for speed
        qv24 = np.zeros(n, dtype=np.float64)
        qv24[95:] = qv_pref[96:] - qv_pref[:-96]
        vol_avg_24h = qv24 / 96.0
        vol_surge = (qv24 >= 15_000_000.0) & (qv > 2.0 * vol_avg_24h)
        in_oos = (ts >= OOS_START_MS) & (ts <= OOS_END_MS)

        idx_a = np.where(in_oos & vol_surge & (cl > hi_72h))[0]
        idx_b = np.where(in_oos & vol_surge & (cl > hi_7d))[0]
        idx_d_short = np.where(in_oos & vol_surge & (cl < lo_72h))[0]

        # 1. T60-A (72h Long Market) & T60-C (72h Long -0.5*ATR Retest Limit) & T60-D Long leg
        last_cd_a = 0
        last_cd_c = 0
        for k in idx_a:
            if k < 288 or k + 1 >= n:
                continue
            tk = int(ts[k])
            b_macro = btc_vs_ema30_map.get(tk)
            if b_macro is None or not (b_macro > 0.0):
                continue
            atr_sig = float(atr[k])
            if not (atr_sig > 0):
                continue

            # T60-A (and T60-D Long leg): 8h per-symbol cooldown
            if tk >= last_cd_a:
                sim = simulate_causal_chandelier(ts, op, hi, lo, cl, atr, fts, fpref, k + 1, True, atr_sig, 288)
                if sim is not None:
                    gross_f, eb, rsn, exit_ts = sim
                    ym = datetime.fromtimestamp(tk / 1000, tz=timezone.utc).strftime("%Y-%m")
                    rec = {
                        "sym": sym, "ts": int(ts[k + 1]), "ym": ym, "side": "LONG",
                        "qv24_usd": float(qv24[k]), "gross_f": gross_f, "eb": eb, "exit_ts": exit_ts, "rsn": rsn,
                    }
                    cands_a.append(rec)
                    cands_d.append(rec)
                    last_cd_a = tk + 8 * HOUR_MS

            # T60-C (-0.5 * ATR Retest Limit, 4-bar TTL, 8h per-symbol cooldown)
            if tk >= last_cd_c:
                last_cd_c = tk + 8 * HOUR_MS
                t60c_audit["signals"] += 1
                sig_cl = float(cl[k])
                pb_px = sig_cl - min(0.08 * sig_cl, 0.5 * atr_sig)
                # Compute hypothetical market return for adverse-selection comparison
                hyp_mkt = simulate_causal_chandelier(ts, op, hi, lo, cl, atr, fts, fpref, k + 1, True, atr_sig, 288)
                hyp_ret = (hyp_mkt[0] - 0.40) if hyp_mkt is not None else None

                fill_j = -1
                fill_px = pb_px
                for j in range(k + 1, min(n, k + 5)):  # 4-bar TTL
                    if lo[j] <= pb_px:
                        fill_j = j
                        fill_px = min(float(op[j]), pb_px)
                        break

                if fill_j >= 0:
                    sim_c = simulate_causal_chandelier(
                        ts, op, hi, lo, cl, atr, fts, fpref, fill_j, True, atr_sig, 288,
                        entry_price_override=fill_px, check_fill_bar_sl_only_after_fill=True,
                    )
                    if sim_c is not None:
                        gross_f, eb, rsn, exit_ts = sim_c
                        t60c_audit["filled"] += 1
                        t60c_audit["filled_lim_rets"].append(gross_f - 0.25)
                        if hyp_ret is not None:
                            t60c_audit["filled_mkt_rets"].append(hyp_ret)
                        ym = datetime.fromtimestamp(int(ts[fill_j]) / 1000, tz=timezone.utc).strftime("%Y-%m")
                        cands_c.append({
                            "sym": sym, "ts": int(ts[fill_j]), "ym": ym, "side": "LONG",
                            "qv24_usd": float(qv24[k]), "gross_f": gross_f, "eb": eb, "exit_ts": exit_ts, "rsn": rsn,
                        })
                else:
                    t60c_audit["missed"] += 1
                    if hyp_ret is not None:
                        t60c_audit["missed_mkt_rets"].append(hyp_ret)

        # 2. T60-B (7d Breakout Long Market, 96h max hold)
        last_cd_b = 0
        for k in idx_b:
            if k < 672 or k + 1 >= n:
                continue
            tk = int(ts[k])
            if tk < last_cd_b:
                continue
            b_macro = btc_vs_ema30_map.get(tk)
            if b_macro is None or not (b_macro > 0.0):
                continue
            atr_sig = float(atr[k])
            if not (atr_sig > 0):
                continue
            sim = simulate_causal_chandelier(ts, op, hi, lo, cl, atr, fts, fpref, k + 1, True, atr_sig, 384)
            if sim is not None:
                gross_f, eb, rsn, exit_ts = sim
                ym = datetime.fromtimestamp(tk / 1000, tz=timezone.utc).strftime("%Y-%m")
                cands_b.append({
                    "sym": sym, "ts": int(ts[k + 1]), "ym": ym, "side": "LONG",
                    "qv24_usd": float(qv24[k]), "gross_f": gross_f, "eb": eb, "exit_ts": exit_ts, "rsn": rsn,
                })
                last_cd_b = tk + 8 * HOUR_MS

        # 3. T60-D Short leg (72h Breakdown Short Market, btcVsEma30 < 0)
        last_cd_ds = 0
        for k in idx_d_short:
            if k < 288 or k + 1 >= n:
                continue
            tk = int(ts[k])
            if tk < last_cd_ds:
                continue
            b_macro = btc_vs_ema30_map.get(tk)
            if b_macro is None or not (b_macro < 0.0):
                continue
            atr_sig = float(atr[k])
            if not (atr_sig > 0):
                continue
            sim = simulate_causal_chandelier(ts, op, hi, lo, cl, atr, fts, fpref, k + 1, False, atr_sig, 288)
            if sim is not None:
                gross_f, eb, rsn, exit_ts = sim
                ym = datetime.fromtimestamp(tk / 1000, tz=timezone.utc).strftime("%Y-%m")
                cands_d.append({
                    "sym": sym, "ts": int(ts[k + 1]), "ym": ym, "side": "SHORT",
                    "qv24_usd": float(qv24[k]), "gross_f": gross_f, "eb": eb, "exit_ts": exit_ts, "rsn": rsn,
                })
                last_cd_ds = tk + 8 * HOUR_MS

    elapsed = time.time() - t0
    print(f"Scanned {coins_scanned} non-excluded USDT perps in {elapsed:.1f}s | Cands: A={len(cands_a)}, B={len(cands_b)}, C={len(cands_c)}, D={len(cands_d)}")
    return (
        pd.DataFrame(cands_a),
        pd.DataFrame(cands_b),
        pd.DataFrame(cands_c),
        pd.DataFrame(cands_d),
        t60c_audit,
    )


def run_t60_portfolio(
    df_cands: pd.DataFrame,
    fee_bps: float = 40.0,
    max_slots: int = 10,
    max_per_4h: int = 2,
    seed: int = 123,
):
    """Exact 10-slot Pace2 portfolio simulation with daily UTC equity curve aligned to 2025-10-01..2026-12-25."""
    day_grid = [t for t in range(OOS_START_MS, OOS_END_MS + 2 * DAY_MS, DAY_MS)]
    start_eq = 1000.0

    if df_cands.empty:
        return {
            "final_eq": start_eq, "net_pct": 0.0, "cagr": 0.0, "sharpe": 0.0,
            "max_dd": 0.0, "calmar": 0.0, "pf": 0.0, "wr": 0.0, "n": 0,
            "n_long": 0, "n_short": 0, "avg_win": 0.0, "avg_loss": 0.0,
            "daily_series": pd.Series(start_eq, index=day_grid),
        }

    rng = np.random.default_rng(seed)
    df_s = df_cands.copy()
    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s = df_s.sort_values(["ts", "qv24_usd", "rnd_tie"], ascending=[True, False, True]).reset_index(drop=True)

    fee_pct = fee_bps / 100.0
    eq = start_eq
    peak = start_eq
    max_dd = 0.0
    active = []
    recent_long = []
    recent_short = []
    exec_rets = []
    n_long, n_short = 0, 0

    daily_eq_vals = {}
    grid_idx = 0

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
                dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                if dd > max_dd:
                    max_dd = dd
                exec_rets.append(p["ret"])
            else:
                keep.append(p)
        active = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        while grid_idx < len(day_grid) and day_grid[grid_idx] <= ts:
            advance_to(day_grid[grid_idx])
            daily_eq_vals[day_grid[grid_idx]] = eq
            grid_idx += 1

        advance_to(ts)
        if len(active) >= max_slots:
            continue
        if any(p["sym"] == row.sym for p in active):
            continue

        if max_per_4h > 0:
            if row.side == "LONG":
                recent_long = [t for t in recent_long if ts - t < 4 * HOUR_MS]
                if len(recent_long) >= max_per_4h:
                    continue
            else:
                recent_short = [t for t in recent_short if ts - t < 4 * HOUR_MS]
                if len(recent_short) >= max_per_4h:
                    continue

        notional = eq / max_slots
        if notional <= 10.0:
            continue

        ret = max(-100.0, float(row.gross_f) - fee_pct)
        active.append({
            "sym": row.sym, "side": row.side, "exit_ts": int(row.exit_ts),
            "notional": notional, "ret": ret,
        })
        if row.side == "LONG":
            n_long += 1
            recent_long.append(ts)
        else:
            n_short += 1
            recent_short.append(ts)

    while grid_idx < len(day_grid):
        advance_to(day_grid[grid_idx])
        daily_eq_vals[day_grid[grid_idx]] = eq
        grid_idx += 1
    advance_to(10**18)
    daily_eq_vals[day_grid[-1]] = eq

    daily_series = pd.Series([daily_eq_vals[t] for t in day_grid], index=day_grid, dtype=np.float64)
    return summarize_equity_and_trades(daily_series, exec_rets, n_long, n_short, max_dd)


def summarize_equity_and_trades(daily_series: pd.Series, exec_rets, n_long: int, n_short: int, max_dd_trade: float):
    start_eq = float(daily_series.iloc[0])
    eq = float(daily_series.iloc[-1])
    arr = np.array(exec_rets, dtype=np.float64)
    w = arr[arr > 0]
    l = arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else (99.0 if len(w) else 0.0)
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    avg_win = float(w.mean()) if len(w) else 0.0
    avg_loss = float(l.mean()) if len(l) else 0.0

    net_pct = ((eq - start_eq) / start_eq) * 100.0
    days = max(1.0, (daily_series.index[-1] - daily_series.index[0]) / DAY_MS)
    years = days / 365.0
    cagr = (((eq / start_eq) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0

    eq_arr = daily_series.to_numpy()
    running_peak = np.maximum.accumulate(eq_arr)
    dd_daily = float(np.max((running_peak - eq_arr) / np.maximum(1.0, running_peak)) * 100.0)
    max_dd = max(max_dd_trade, dd_daily)
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0

    d_rets = np.diff(eq_arr) / np.maximum(1.0, eq_arr[:-1])
    sharpe = (float(d_rets.mean()) / float(d_rets.std())) * math.sqrt(365.0) if len(d_rets) > 10 and d_rets.std() > 1e-9 else 0.0

    return {
        "final_eq": round(eq, 2),
        "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2),
        "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2),
        "pf": round(pf, 2),
        "wr": round(wr, 1),
        "n": len(arr),
        "n_long": n_long,
        "n_short": n_short,
        "avg_win": round(avg_win, 2),
        "avg_loss": round(avg_loss, 2),
        "daily_series": daily_series,
    }


def build_slot58_daily_series(fee_bps: float = 40.0, seed: int = 123):
    """Exact #58 V7_SNIPER_SHADOW (`v8-UP10-SQ`) daily equity series aligned to the same UTC day grid."""
    df = pd.read_csv(CSV_PATH)
    df["qv24_usd"] = 10.0 ** df["qv24Log"]
    df["is_btc_flush"] = ((df["btc4h"] < -3.0) | (df["btc24"] < -6.0)).astype(int)

    oos_l_5m = walk_forward_longs_v6(df[df["side"] == "LONG"].reset_index(drop=True))
    fl_5m = oos_l_5m[(oos_l_5m["is_btc_flush"] == 1) & (oos_l_5m["ml_pct"] >= 0.75)].copy()
    sq_10m = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= "2025-10") & (df["qv24_usd"] >= 10_000_000.0)].copy().reset_index(drop=True)
    sq_10m["ml_score"] = -sq_10m["chg24"].values / 10.0
    pool = pd.concat([fl_5m, sq_10m], ignore_index=True)

    rng = np.random.default_rng(seed)
    pool["rnd_tie"] = rng.random(len(pool))
    pool["prio"] = np.where((pool["side"] == "LONG") & (pool["is_btc_flush"] == 1), 0, 1)
    pool = pool.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    day_grid = [t for t in range(OOS_START_MS, OOS_END_MS + 2 * DAY_MS, DAY_MS)]
    fee_delta_pct = (fee_bps - 40.0) / 100.0
    eq = 1000.0
    peak = 1000.0
    max_dd = 0.0
    active = []
    recent_l, recent_s = [], []
    exec_rets = []
    n_l, n_s = 0, 0
    daily_eq_vals = {}
    grid_idx = 0

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                eq += p["notional"] * (p["ret"] / 100.0)
                if eq > peak:
                    peak = eq
                dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                if dd > max_dd:
                    max_dd = dd
                exec_rets.append(p["ret"])
            else:
                keep.append(p)
        active = keep

    for row in pool.itertuples():
        ts = int(row.ts)
        while grid_idx < len(day_grid) and day_grid[grid_idx] <= ts:
            advance_to(day_grid[grid_idx])
            daily_eq_vals[day_grid[grid_idx]] = eq
            grid_idx += 1
        advance_to(ts)
        if len(active) >= 10 or any(p["sym"] == row.sym for p in active):
            continue
        if row.side == "LONG":
            recent_l = [t for t in recent_l if ts - t < 4 * HOUR_MS]
            if len(recent_l) >= 2:
                continue
            mult = 1.0
        else:
            recent_s = [t for t in recent_s if ts - t < 4 * HOUR_MS]
            if len(recent_s) >= 2:
                continue
            mult = 1.5
        notional = (eq / 10.0) * mult
        if notional <= 10.0:
            continue
        ret = float(row.ret_none) - fee_delta_pct
        eb = max(1, int(row.eb_none))
        active.append({"sym": row.sym, "exit_ts": ts + eb * M15_MS, "notional": notional, "ret": ret})
        if row.side == "LONG":
            n_l += 1
            recent_l.append(ts)
        else:
            n_s += 1
            recent_s.append(ts)

    while grid_idx < len(day_grid):
        advance_to(day_grid[grid_idx])
        daily_eq_vals[day_grid[grid_idx]] = eq
        grid_idx += 1
    advance_to(10**18)
    daily_eq_vals[day_grid[-1]] = eq

    ds = pd.Series([daily_eq_vals[t] for t in day_grid], index=day_grid, dtype=np.float64)
    return summarize_equity_and_trades(ds, exec_rets, n_l, n_s, max_dd)


def evaluate_50_50_blend(s58: pd.Series, st60: pd.Series):
    """Evaluate 50/50 capital-split blend ($500 in #58 + $500 in T60) and daily return correlation."""
    e58 = s58.to_numpy()
    et60 = st60.to_numpy()
    r58 = np.diff(e58) / np.maximum(1.0, e58[:-1])
    rt60 = np.diff(et60) / np.maximum(1.0, et60[:-1])
    corr = float(np.corrcoef(r58, rt60)[0, 1]) if (r58.std() > 1e-12 and rt60.std() > 1e-12) else 0.0

    # Capital-split 50/50 ($500 each, no artificial rebalancing boost)
    blend_eq = 0.5 * e58 + 0.5 * et60
    start_eq = float(blend_eq[0])
    final_eq = float(blend_eq[-1])
    net_pct = ((final_eq - start_eq) / start_eq) * 100.0
    days = max(1.0, (s58.index[-1] - s58.index[0]) / DAY_MS)
    years = days / 365.0
    cagr = (((final_eq / start_eq) ** (1.0 / years)) - 1.0) * 100.0 if final_eq > 0 else -100.0
    peak = np.maximum.accumulate(blend_eq)
    max_dd = float(np.max((peak - blend_eq) / np.maximum(1.0, peak)) * 100.0)
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    dr = np.diff(blend_eq) / np.maximum(1.0, blend_eq[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0

    return {
        "corr": round(corr, 3),
        "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2),
        "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2),
    }


def main():
    df_a, df_b, df_c, df_d, t60c_audit = extract_all_t60_candidates()

    variants = [
        ("T60-A (72h Brk Mkt)",      df_a, 40.0, 70.0),
        ("T60-B (7d Brk Mkt)",       df_b, 40.0, 70.0),
        ("T60-C (72h -0.5ATR Lim)",  df_c, 25.0, 50.0),
        ("T60-D (72h Bi-Dir Mkt)",   df_d, 40.0, 70.0),
    ]

    s58_real = build_slot58_daily_series(40.0)
    s58_str = build_slot58_daily_series(70.0)

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER v9 — TREND & BREAKOUT CANDIDATE FOR SLOT #60 ===")
    log("Window: 15 unseen OOS months (2025-10-01 to 2026-12-25) | Strictly Causal Chandelier ATR Trail")
    log("Universe: USDT Perps >= $15M 24h vol, >= 200 closed 15m bars (excl BTC/stables/TradFi)")
    log("Portfolio: 10 max slots (1.0x equal), Pace2 (max 2/4h/side), 8h per-symbol cooldown\n")

    hdr = f"{'Variant':24s} | {'Fee':6s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'WR%':5s} | {'Trades(L/S)':12s} | {'AvgW%':6s} | {'AvgL%':6s}"
    log(hdr)
    log("-" * len(hdr))

    results = {}
    for name, df_v, f_real, f_str in variants:
        r_real = run_t60_portfolio(df_v, fee_bps=f_real)
        r_str = run_t60_portfolio(df_v, fee_bps=f_str)
        results[name] = {"REAL": r_real, "STR": r_str}
        for tag, fbps, res in [("REAL", f_real, r_real), ("STR ", f_str, r_str)]:
            tstr = f"{res['n']:3d}({res['n_long']}/{res['n_short']})"
            log(
                f"{name:24s} | {tag}{int(fbps):2d} | {res['net_pct']:+6.1f}% | {res['cagr']:+6.1f}% | "
                f"{res['sharpe']:+5.2f} | {res['max_dd']:5.1f}% | {res['calmar']:+5.2f} | {res['pf']:4.2f} | "
                f"{res['wr']:4.1f}% | {tstr:12s} | {res['avg_win']:+5.2f}% | {res['avg_loss']:+5.2f}%"
            )

    # T60-C Adverse Selection Audit
    sig_n = t60c_audit["signals"]
    fill_n = t60c_audit["filled"]
    miss_n = t60c_audit["missed"]
    fill_pct = (100.0 * fill_n / sig_n) if sig_n else 0.0
    f_mkt_avg = float(np.mean(t60c_audit["filled_mkt_rets"])) if t60c_audit["filled_mkt_rets"] else 0.0
    m_mkt_avg = float(np.mean(t60c_audit["missed_mkt_rets"])) if t60c_audit["missed_mkt_rets"] else 0.0
    f_lim_avg = float(np.mean(t60c_audit["filled_lim_rets"])) if t60c_audit["filled_lim_rets"] else 0.0

    log("\n=== T60-C (-0.5*ATR RETEST LIMIT) ADVERSE SELECTION AUDIT ===")
    log(f"Signals: {sig_n} | Filled (4-bar TTL): {fill_n} ({fill_pct:.1f}%) | Missed: {miss_n} ({100.0 - fill_pct:.1f}%)")
    log(f"Hypothetical Market Avg Ret (Filled signals): {f_mkt_avg:+.2f}% | (Missed-rocket signals): {m_mkt_avg:+.2f}%")
    log(f"Actual Limit-Filled Avg Ret (25 bps RT):      {f_lim_avg:+.2f}%")

    # Portfolio Synergy Check vs #58 V7_SNIPER_SHADOW (v8-UP10-SQ)
    log("\n=== PORTFOLIO SYNERGY CHECK: #58 V7_SNIPER_SHADOW (v8-UP10-SQ) + 50/50 T60 BLENDS ===")
    shdr = f"{'Portfolio':34s} | {'Fee':4s} | {'Corr':6s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s}"
    log(shdr)
    log("-" * len(shdr))
    for tag, b58 in [("REAL", s58_real), ("STR ", s58_str)]:
        log(f"{'#58 Standalone (v8-UP10-SQ)':34s} | {tag:4s} | {'1.000':>6s} | {b58['net_pct']:+6.1f}% | {b58['cagr']:+6.1f}% | {b58['sharpe']:+5.2f} | {b58['max_dd']:5.1f}% | {b58['calmar']:+5.2f}")

    best_name = max(results.keys(), key=lambda k: (results[k]["STR"]["pf"], results[k]["STR"]["calmar"]))
    blends = {}
    for name, _, _, _ in variants:
        b_real = evaluate_50_50_blend(s58_real["daily_series"], results[name]["REAL"]["daily_series"])
        b_str = evaluate_50_50_blend(s58_str["daily_series"], results[name]["STR"]["daily_series"])
        blends[name] = {"REAL": b_real, "STR": b_str}
        for tag, bl in [("REAL", b_real), ("STR ", b_str)]:
            log(f"{'50/50 #58 + ' + name:34s} | {tag:4s} | {bl['corr']:+6.3f} | {bl['net_pct']:+6.1f}% | {bl['cagr']:+6.1f}% | {bl['sharpe']:+5.2f} | {bl['max_dd']:5.1f}% | {bl['calmar']:+5.2f}")

    best_str = results[best_name]["STR"]
    best_blend_str = blends[best_name]["STR"]
    pass_pf = best_str["pf"] > 1.15
    pass_dd = best_str["max_dd"] < 25.0
    pass_calmar = best_blend_str["calmar"] > s58_str["calmar"]
    promote = pass_pf and pass_dd and pass_calmar

    log("\n=== SLOT #60 PROMOTION GATE VERDICT ===")
    log(f"Best T60 Variant: {best_name}")
    log(f"  1. STRESS PF > 1.15:              {best_str['pf']:.2f}  -> {'PASS' if pass_pf else 'FAIL'}")
    log(f"  2. STRESS MaxDD < 25%:            {best_str['max_dd']:.2f}% -> {'PASS' if pass_dd else 'FAIL'}")
    log(f"  3. 50/50 Blend Calmar > #58 ({s58_str['calmar']:.2f}): {best_blend_str['calmar']:.2f}  -> {'PASS' if pass_calmar else 'FAIL'}")
    log(f"VERDICT: {'PROMOTE TO SLOT #60' if promote else 'REJECT — DO NOT PROMOTE TO SLOT #60'}")

    with open(REPORT_PATH, "w") as f:
        f.write("# Trade Reviewer v9 — Trend & Breakout Candidate Report (Slot #60)\n\n")
        f.write("**Window:** 15 unseen OOS months (`2025-10-01` to `2026-12-25`), strictly causal Chandelier ATR trailing stop (zero intra-bar lookahead).  \n")
        f.write("**Universe:** USDT perpetuals (`>= $15M` 24h quote volume, `>= 200` closed 15m bars, excl. BTCUSDT/stables/TradFi).  \n")
        f.write("**Portfolio Rules:** `10` max slots (`1.0x` equal), `Pace2` (max 2 entries per rolling 4h per side), `8h` per-symbol cooldown.\n\n")
        f.write("## Existing Repo Books Audited (No Duplication)\n")
        f.write("- `#52 SLSS_CTRL_BLIND` (`shadowSlSsExecLab.js`): `STRONG_LONG`/`STRONG_SHORT` 8h TP1->BE reversal control.\n")
        f.write("- `Shadow Wallet T1` (`shadowWalletTrend.js`): Daily `SMA(50)` long-only trend overlay on 10 majors only (25% vol target).\n")
        f.write("- `Shadow Wallet R1` (`shadowWalletResMom.js`): Weekly cross-sectional residual momentum (`RM50_7T`, dollar-neutral).\n")
        f.write("- `labStrongLong5Layer2026.js` (`TREND_60`/`TREND_75`): Uptrend dip-buying near VWAP/EMA20, not a breakout/Chandelier trail.\n\n")
        f.write("## OOS Results & Portfolio Synergy\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")

    print(f"\nSaved -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
