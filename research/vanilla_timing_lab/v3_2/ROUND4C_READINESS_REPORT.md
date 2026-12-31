# Round 4C Final Readiness Report — Cross-Venue Audit & Rehearsed `v2.2` Logger Patch

> **Isolation & Status:** Strictly inside `research/vanilla_timing_lab/v3_2/`. **ZERO** production edits, **ZERO** daemon restarts (`PID 15868` & `v2.1` collector `PID 8711` untouched), **ZERO** deletion/rotation of existing archives, **NO promotion**, **`C1`/`C2` frozen unchanged**. No retrospective "corrected wallet equity" assigned.

## 1. Cross-Venue `1m` Exit-Materiality Audit (`r4c_cross_venue_audit.json`)

- **Frozen Wallet A Snapshot:** [frozen_paper_trades_snapshot.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_2/audit/frozen_paper_trades_snapshot.json) (`SHA-256: d8064466705fbb3bccb5e4ec765081f1debb68a21827771fe0a1143cf895cdb4`; `100` closed, `6` open, `140` vetoes — **`71 MEXC / 18 GATE / 10 BINANCE / 1 OKX`**).
- **Coverage (`90` non-Binance closed trades, exact `SYM_USDT` contract IDs, `0` unit mismatches in `[0.80, 1.20]`, `0` gaps):**
  - **`MEXC` (`71` closed):** `71/71` same-venue `MEXC` `1m` OK · `68/71` Binance `1m` OK (`3` unlisted).
    - **First-touch exit reason differed (`MEXC 1m` vs `BINANCE 1m`, same-bar SL-first): `5 / 68` (`7.35%`)**, and **`4 / 39` (`10.26%`) of `STRONG_LONG`!**
    - `firstTouchPxDiff >= 0.5%`: **`5 / 68`** (`MAGMAUSDT STRONG_LONG`: `MEXC=TP2_HIT` vs `BN=BE_STOP`, **`+17.74%`** px diff; `ZRXUSDT STRONG_LONG`: `TP2_HIT` vs `BE_STOP`, **`+5.94%`**; `FFUSDT STRONG_LONG`: `BE_STOP` vs `TP2_HIT`, **`-4.08%`**; `ARXUSDT STRONG_LONG`: `BE_STOP` vs `HARD_SL`, **`+3.20%`**; `ZILUSDT STRONG_SHORT`: `HARD_SL` vs `BE_STOP`, **`+3.29%`**).
    - `maxWickDiff >= 1.0%`: **`3 / 68`** (`BANKUSDT 1.62%`, `FFUSDT 1.25%`, `MAGMAUSDT 1.11%`).
    - `loggedVsSvReasonDiffered` (excl. `ML_MON_V2_CUT`): **`14 / 68`** (reflecting intraminute fills / missing historical ML exit reconstruction — NOT reconstructed here!).
  - **`GATE` (`18` closed):** `17/18` Binance `1m` OK (`1` unlisted), `0/18` same-venue OK (`api.gateio.ws` unreachable from host — flagged honestly!).
  - **`OKX` (`1` closed):** `0` Binance-listed, `0` same-venue.
- **Materiality verdict:** **YES — cross-venue exit substitution is material** (`10.3%` of `MEXC` `STRONG_LONG` trades flipped TP2/BE/SL outcome between `MEXC` and `BINANCE` `1m` bars!). Future prospective validation MUST record **same-venue** `1m` telemetry (never treat `binance_1m` as `MEXC`/`GATE` truth).

## 2. Isolated Integration Rehearsal (`7/7` PASS, Zero Production Edits)

- Patched lab copies in `v3_2/integration_rehearsal/patched/` (`liveTape.js`, `paperLogger.js`, `scanner.js`) vs `orig/`.
- **Exact diff:** [PROPOSED_CHANGES.diff](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_2/integration_rehearsal/PROPOSED_CHANGES.diff) (`495` lines).
- **Suite:** [test_r4c_rehearsal.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_2/integration_rehearsal/test_r4c_rehearsal.mjs) — **`7/7` PASS**:
  - `R1`: Baseline Wallet A decisions & ledger **100% bit-for-bit identical** `ON` vs `OFF` (ignoring additive `decisionId`); `ENTRY`/`EXIT` events carry identical `decisionId`.
  - `R2`: Full `20`-level OB parity + preserved `null` missingness (`topRatio`, `retailPct` never coerced to `1.0`/`50`).
  - `R3`: Transitions **including `→ CHOP_NO_TRADE`** captured immediately without dedupe suppression.
  - `R4`: Independent read-only same-venue open-position telemetry (`fetchSameVenueOpenTelemetryReadOnly`), bounded `maxPerCycle`, exact `1m` close/event timestamps, explicit `fundingProvenance` (never mutates execution!).
  - `R5`: Single oversized record cap (`> 512 KiB`): trims candles → drops with persistent `OVERSIZED_RECORD_DROPPED` gap marker if still oversized, zero throw, `captureIntegrity.complete === false`.
  - `R6`: `ENOSPC` + actionable queue overflow (`droppedActionableBp: 1`, `diskErrors: 2`) persist to `data_quality_gaps.jsonl` and flip `captureIntegrity.complete === false` (fail closed!).
  - `R7`: Default **OFF** (`LIVE_TAPE_VERSION` unset) preserves exact `v1` format.

## 3. Storage Budget (No Auto-Delete / No Auto-Rotate)
Based on Round 4B's **200 real `Dec 28` cycles** (`7,535` cycles/day; `~155–170 MiB/day` gz incl. estimated `10→20` levels, actionable un-deduping & open-position telemetry):
- **`14` days:** **`~2.1–2.4 GiB`** gzipped
- **`30` days:** **`~4.5–5.0 GiB`** gzipped
*(No existing archives deleted or rotated without explicit owner approval.)*

## 4. Exact Deployment / Restart / Rollback Plan (For Owner Approval ONLY)
1. **Back up** `src/engine/liveTape.js`, `src/backtest/paperLogger.js`, `src/engine/scanner.js` (note: review `PROPOSED_CHANGES.diff` first; `paperLogger.js` is locked except under explicit user unlock).
2. **Apply patch** keeping **`LIVE_TAPE_VERSION` unset (`v1` default)** and verify existing repo tests pass.
3. **One clean restart** of `node server.js` with `LIVE_TAPE_VERSION=v2_2` (optional `LIVE_TAPE_MAX_OB_LEVELS=20`, separate `data_quality_gaps.jsonl` check).
4. **24h smoke check:** verify `*.v2_2.jsonl.gz` records `obLevelsStored === 20`, `decisionId` links to `paper_trades.json`, `data_quality_gaps.jsonl` stays empty (or inspect errors), and disk growth stays within `~155–170 MiB/day`.
5. **Instant rollback:** unset `LIVE_TAPE_VERSION` (falls back to exact `v1` path) and restart `node server.js`; zero ledger schema migration required.
