# Round 4D Report — Blocker Fixes, Actual `runScan()` E2E Rehearsal & Strict Full-Bar Cross-Venue Audit

**Status:** **ISOLATED LAB ONLY — NOT INSTALLED / NOT DEPLOYED.** Production files, live daemon (`PID 15868`), isolated `v2.1` broad-flush forward shadow collector (`PID 8711`), ledgers, weights, and settings remain untouched. `C1_SL_SCORE72_EARLY` and `C2_HOLD_PRE_BOS_68` remain **frozen** (zero threshold experiments run). Owner is **not** asked to approve deployment yet.

## 1. Round 4D Blockers Resolved (Review-Ready Diff)

Unified diff: [PROPOSED_CHANGES.diff](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/integration_rehearsal/PROPOSED_CHANGES.diff) (**523 lines**, 3 files: `liveTape.js`, `paperLogger.js`, `scanner.js`).

| Round 4C Blocker | Round 4D Fix | Verification |
| --- | --- | --- |
| `scanner.js` did not pass `decisionIdBySym` / `onPaperEvent` into `recordLiveScan`; `fetchSameVenueOpenTelemetryReadOnly` never invoked | `patched/scanner.js:158-181` (with `nowMs` confirmed in scope at line `51`) builds `decisionIdBySym`, passes `decisionIdBySym`, `onPaperEvent`, `onOpenTradesSnapshot` into `recordLiveScan`, then chains non-blocking into `fetchSameVenueOpenTelemetryReadOnly` → `recordLiveTapeCycle`. Original lines run verbatim when `LIVE_TAPE_VERSION !== 'v2_2'`. | `E5`, `E8a`, `E8b` |
| `v3_2` `liveTape.js` rewrote `v1` fallback, dropped exports, used absolute `/Users/...` path | `patched/liveTape.js` keeps **all original `v1` code and all `5/5` exports** (`DEFAULT_LIVE_TAPE_DIR`, `hydrateTapeSnapshot`, `listLiveTapeDays`, `readLiveTapeDay`, `recordLiveTapeCycle`) verbatim — `V1_HEAD_DIFFS = 0`, `V1_BODY_SHIFT6_DIFFS = 0` outside `+1` `import crypto`, `...v22Extras`, and a `+4`-line `v2_2` guard. Zero `/Users/` paths across all 3 patched files. Relative import `./microstructure.js` preserved. | `E1`, `E2`, `E3` |
| `R1` only tested `enableMl: false` | `E4` verifies identical Wallet A ledger and decisions ON vs OFF under **both `enableMl: false` and `enableMl: true`**. | `E4` |
| `fetchSameVenueOpenTelemetryReadOnly` returned close-only on MEXC/Binance | Returns full closed `1m` OHLCV bars (`{ bar1mOpenTs, bar1mCloseTs, open, high, low, close, volume }`) plus `observedWallMs`, `fundingRate`, `fundingProvenance`, and explicit `status` (strictly `bar1mOpenTs + 60_000 <= nowMs`). Never maps `GATE`/`OKX` to Binance (`telemetryVenue: null`, `status: '<VENUE>_UNAVAILABLE_OR_UNWIRED'`). | `E5`, `E8b` |
| Unit tests injected options directly; `scanner.js` itself was never executed | Added [test_r4d_scanner_e8.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/integration_rehearsal/test_r4d_scanner_e8.mjs), copying patched `{scanner.js, liveTape.js, paperLogger.js}` verbatim into an isolated temp ESM sandbox with stubbed exchanges/unrelated shadow wallets and mocked `globalThis.fetch`, executing **`runScan()`** directly OFF (`E8a`) and ON (`E8b`). | `E8a`, `E8b` |
| `syncOpenTradePrices` not wired to `v2.2` exits | `patched/paperLogger.js:516-556` exports `syncOpenTradePrices` (additive), accepts optional DI hooks, and calls `recordV22SyncEvent({ ...e, kind: 'SYNC_EXIT' })` **only** when `LIVE_TAPE_VERSION === 'v2_2'`. | `E5`, `E6` |

**Minor known caveat (flagged before any future deploy):**
- Because original `listLiveTapeDays()` is kept byte-for-byte unchanged and filters `.endsWith('.jsonl.gz')`, writing `*.v2_2.jsonl.gz` / `*.v2_2_sync.jsonl.gz` into the same `DEFAULT_LIVE_TAPE_DIR` would cause `listLiveTapeDays()` to list them alongside `v1` daily files. Before any future production enablement, decide whether to place `v2.2` files in a sibling directory (e.g. `live_tape_v2_2/`) or filter by `/^\d{4}-\d{2}-\d{2}\.jsonl\.gz$/`.

## 2. Rehearsal Test Counts (All Isolated, Zero Real Network / Real Ledger)

1. **[test_r4d_e2e.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/integration_rehearsal/test_r4d_e2e.mjs): `7/7 PASS` (exit `0`)**
   - `E1`: Zero absolute `/Users/` imports across `liveTape.js`, `paperLogger.js`, `scanner.js`.
   - `E2`: `5/5` original `liveTape.js` exports preserved.
   - `E3`: Default OFF `v1` output is JSON-structurally identical (`assert.deepEqual`) to `orig/liveTape.js`.
   - `E4`: Wallet A ledger & decisions identical ON vs OFF under **both** `enableMl: false` and `enableMl: true`.
   - `E5`: End-to-end `recordLiveScan → paperStore → full OHLC same-venue telemetry → v2.2 tape + syncOpenTradePrices SYNC_EXIT` linked by `decisionId` (`GATE` unmapped).
   - `E6`: Default OFF makes zero `v2.2` sync/telemetry writes.
   - `E7`: Telemetry fetch throw + `ENOSPC` disk failure contained without throwing; `captureIntegrity.complete === false`.
2. **[test_r4d_scanner_e8.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/integration_rehearsal/test_r4d_scanner_e8.mjs): `2/2 PASS` (exit `0`, temp sandbox cleaned)**
   - `E8a`: Actual `patched/scanner.js` `runScan()` OFF → `v1` `.jsonl.gz` written, `0` `v2.2` files, `0` `v2.2` telemetry calls (`6` existing `paperLogger.js` Binance calls across 2 seeded open trades, confirming baseline behavior unchanged).
   - `E8b`: Actual `patched/scanner.js` `runScan()` ON (`LIVE_TAPE_VERSION=v2_2`) → `.v2_2.jsonl.gz` written with `20`-level OB, `decisionId` linked across `entries`, `liveEval`, `entryExitEvents`, **and** persisted `paper_trades.json`; `4` `openPosTelemetry` entries (`2` Binance with full OHLCV + `BINANCE_PREMIUM_INDEX_LIVE`; `2` Gate with `telemetryVenue: null`, `GATE_UNAVAILABLE_OR_UNWIRED`); exact HTTP fetch delta **`+4`** (`2` Binance open trades × `[klines?interval=1m&limit=5 + premiumIndex]`, `0` Gate substitution).

**Note:** Existing `paperLogger.js` `fetchLiveTelemetryForOpen` still fetches Binance (`klines limit=3`, `premiumIndex`, `openInterestHist`) for non-Binance trades as observed in `E8a`; no execution or routing logic was altered.

## 3. Strict Full-Bar Cross-Venue Exit Audit (Supersedes Round 4C `ceil(exitTime)`)

Script: [r4d_strict_cross_venue_audit.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/audit/r4d_strict_cross_venue_audit.mjs)
Summary JSON: [r4d_strict_cross_venue_audit.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/audit/r4d_strict_cross_venue_audit.json)
Raw saved OHLCV + `obsWallMs` (**90** non-Binance closed trades, `1.26 MB`): [raw_venue_1m_bars.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/audit/raw_venue_1m_bars.jsonl)
Frozen snapshot (`SHA-256: d8064466705fbb3bccb5e4ec765081f1debb68a21827771fe0a1143cf895cdb4`, verified): [frozen_paper_trades_snapshot.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_2/audit/frozen_paper_trades_snapshot.json)
Rule: **strict full closed `1m` bars only** (`barOpenTs >= ceil(entryTime / M1) * M1` AND `barCloseTs = barOpenTs + M1 <= floor(exitTime / M1) * M1`). Partial entry/exit boundary touches are separated as `AMBIGUOUS_BOUNDARY_BAR`. Binance peak 1m weight `225/2400` (`aborted: false`). **No retrospective wallet equity assigned.**

| Venue | Total Closed | Same-Venue OK | Binance OK | `AMBIGUOUS_BOUNDARY_BAR` | Clean Strict Full-Bar Comparable | Clean Reason Diff | Clean `|pxDiff| >= 0.5%` | `STRONG_LONG` Clean (`n` / diff / `pxD>=0.5%`) | Strict Wick Diff `>= 1%` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `MEXC` | 71 | 71 | 68 | 44 (`42` both OK) | 26 | **1** | **1** | 16 / **1** / **1** | 2 |
| `GATE` | 18 | 0 (unreachable) | 17 | 7 | 0 | n/a | n/a | 0 / n/a / n/a | n/a |
| `OKX` | 1 | 0 (unreachable) | 0 | 0 | 0 | n/a | n/a | 0 / n/a / n/a | n/a |

- Unit-scale mismatches: `0`; intrabar gaps in strict window: `0`. The `3` MEXC trades without Binance data are `ZHIPUSTOCKUSDT` (`HTTP_400`, unlisted on Binance futures).
- **Only clean strict full-bar divergence (`1/26`, `1/16` `STRONG_LONG`):**
  - `ARXUSDT-1798456824609` (`STRONG_LONG`, MEXC, `entry=0.2216`, `sl=0.21472`, `tp1=0.225286`, `tp2=0.229463`, logged `BE_STOP @ 0.2216`, `107` strict bars, `0` gaps): at `11:40Z` (`1798458000000`), Binance wicked low to `0.2143 <= 0.21472` (`HARD_SL`) while MEXC's same-minute low was `0.2149 > 0.21472` (`NO_TOUCH_IN_STRICT_FULL_BARS @ 0.2231`, **`+3.903%`** px diff, `strictWickDiff=0.28%`).
- **Why Round 4C's `5/68` shrank to `1/26` clean:** the other 5 strict-window mismatches (including `MAGMAUSDT-1798446739781`, `FFUSDT`, `ZRXUSDT`, `ZILUSDT`, `FRAXUSDT`) touched levels inside partial boundary minutes and are now honestly labeled `AMBIGUOUS_BOUNDARY_BAR`. For example, `MAGMAUSDT-1798446739781` (`entry=0.6085`, `tp1=0.659097`, `tp2=0.716441`, logged `TP2_HIT`) hit `0.76986 / 0.7699` inside the partial `15:24Z` exit minute, while inside the `411` strict full bars Binance hit `BE_STOP` (`0.60631`) and MEXC stayed `NO_TOUCH` (`0.60669`).
- **Coverage limitation:** `GATE` (`18/100` closed) and `OKX` (`1/100` closed) cannot be verified same-venue from this host; any future telemetry for them remains explicitly unmapped (`<VENUE>_UNAVAILABLE_OR_UNWIRED`) unless API reachability changes.

## 4. Minimal Rollout & Rollback Plan (For Later Review — Not Requested Yet)

1. Pre-deploy (if/when authorized): optionally route `v2.2` writes to a sibling folder (to keep `listLiveTapeDays()` strictly `v1`-only).
2. Install only the 3 minimal diffs from [PROPOSED_CHANGES.diff](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_3/integration_rehearsal/PROPOSED_CHANGES.diff) with `LIVE_TAPE_VERSION` **unset** (default OFF = identical `v1` behavior, zero extra API calls).
3. Smoke test `v1` parity, then opt in via `LIVE_TAPE_VERSION=v2_2` during a scheduled restart, monitoring `data_quality_gaps.jsonl`, `getLiveTapeCaptureIntegrity()`, Binance 1m weight (expected `+2` requests per open Binance trade per cycle, `0` for Gate/OKX), and disk budget (~`155–170 MiB/day` estimated from Round 4B 200-cycle benchmark).
4. **Instant rollback:** unset `LIVE_TAPE_VERSION` and restart — reverts immediately to byte-identical `v1` capture with zero data loss or schema migration.

## 5. Integrity Checks

- Frozen manifest hashes: **`49/49` verified (`0` mismatches)**.
- Snapshot SHA-256: **`d8064466705fbb3bccb5e4ec765081f1debb68a21827771fe0a1143cf895cdb4` (match)**.
- Daemons alive & untouched: **`PID 15868`** (`node server.js`), **`PID 8711`** (`forward_shadow_collector_v2_1.mjs`, matches `collector.pid`).
- `patched/{liveTape.js, paperLogger.js, scanner.js}`: `node --check` passed (`SYNTAX_OK`).
