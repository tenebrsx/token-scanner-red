# `v3_4` Recording-Only Handoff (For Dot's Independent Verification & Deployment)

**Status:** **ISOLATED LAB ONLY — NOT DEPLOYED / NO RESTART PERFORMED.** Owner approved recording-only + one short restart (07:51 AST), to be executed by Dot **after** independent verification. `v3_3/`, production `src/`, live daemon (`PID 15868`), standalone `v2.1` broad-flush collector (`PID 8711`), ledgers, weights, and `C1`/`C2` remain completely untouched. Zero strategy, routing, ML, wallet, or key changes.

## 1. Exact File List & SHA-256 Manifest

| Role | Path | SHA-256 |
| --- | --- | --- |
| Prod base (unchanged) | `src/engine/liveTape.js` | `e6bd8a383fcc93992339144d8bf5e40061bf189a4dd96f6ad74a082e64911462` |
| Prod base (unchanged) | `src/backtest/paperLogger.js` | `5343dcff668912046bdffe172fb59996332780e8f3c983076ab376e5fc57d012` |
| Prod base (unchanged) | `src/engine/scanner.js` | `5491671f91d0685480a0470cfed6ecf1616bb38e2e330515c4dfb5e1f7788299` |
| `v3_4` patched target | [liveTape.js](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_4/patched/liveTape.js) → `src/engine/liveTape.js` | `db749e700108f6f6341d2d3f898da59d6c32f04e5339b39d747bc7d30390a6de` |
| `v3_4` patched target | [paperLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_4/patched/paperLogger.js) → `src/backtest/paperLogger.js` | `8dce9762eeebe98e4b1f7adc87c747b9d1084f82633321c444bfecd9ca91a681` |
| `v3_4` patched target | [scanner.js](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_4/patched/scanner.js) → `src/engine/scanner.js` | `1f010661eb33512621b3970766b7fb51504c4225e37ac24c55b5e79a2450c28f` |
| Unified diff | [PROPOSED_CHANGES.diff](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_4/PROPOSED_CHANGES.diff) | `86bd12591daface1289d2d5721d74fb8295ca1612281b05325250054a135f4c5` |
| `v3_4` test suite | [test_v3_4_suite.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_4/test_v3_4_suite.mjs) | `7eafdc68ffed6f6e9a45a406b9d8b2c6022e058d860732ddc7271bb4ed921b87` |

- `v3_4/orig/*` matches `src/*` byte-for-byte. Dry-run `patch -p0 < PROPOSED_CHANGES.diff` against copies of `src/*` reproduced all 3 `v3_4/patched/*` files byte-for-byte (`PATCH_APPLIES_BYTE_EXACT_OK`).
- `frozen_manifest.json`: **`49/49` verified (`0` mismatches)**.

## 2. Key `v3_4` Recording-Only Additions (Over `v3_3`)

1. **Independent sibling archive path:** `DEFAULT_LIVE_TAPE_V22_DIR = process.env.LIVE_TAPE_V22_DIR || ~/token_scanner_cache/live_tape_v2_2` (resolved dynamically via `resolveV22Dir()`). When `LIVE_TAPE_VERSION=v2_2`:
   - `recordLiveTapeCycle()` writes `YYYY-MM-DD.v2_2.jsonl.gz` to the sibling dir (unless a test explicitly passes a custom `dir !== DEFAULT_LIVE_TAPE_DIR`).
   - `recordV22SyncEvent()` (`SYNC_EXIT`, `OPEN_POS_TELEMETRY`, `TELEMETRY_STATUS`) and `data_quality_gaps.jsonl` write to the **same** sibling dir.
   - `v1` dir (`~/token_scanner_cache/live_tape`), old logs, `listLiveTapeDays()`, `readLiveTapeDay()`, `hydrateTapeSnapshot()`, and all `5/5` original exports remain completely untouched byte-for-byte. *(Note: while `LIVE_TAPE_VERSION=v2_2` is enabled, `scanner.js` suppresses redundant `v1` cycle writes; existing `v1` files remain readable and untouched.)*
2. **Non-blocking, single-flight, zero-queue telemetry (`createV22TelemetryController`):**
   - `scanner.js` captures `evaluatedAtMs = nowMs`, `cycleId`, and `decisionIdBySym` in per-scan closure scope, awaits `recordLiveScan(...)`, calls synchronous `dispatchV22OpenPosTelemetry(openTradesSnap, { cycleId, evaluatedAtMs })`, and immediately writes the cycle snapshot with `telemetryMeta` (`NONE_OPEN | DISPATCHED_ASYNC | SKIPPED_IN_FLIGHT | SKIPPED_RATE_GUARD`, `lastTelemetryWallMs`, `lastTelemetryAgeMs`, `usedWeight1m`) — snapshot capture is **never** delayed by slow/hung telemetry, and timestamps/`decisionId`s are **never** overwritten or delayed.
   - Zero queue: at most `1` background telemetry batch in flight; overlapping cycles immediately log `TELEMETRY_STATUS: SKIPPED_IN_FLIGHT` in `v2_2_sync.jsonl.gz`. Bounded by a hard outer deadline timer (`hardDeadlineMs = 4500`, `timeoutMs = 3500`, `maxPerCycle = 8`) so a hung socket releases `inFlight = false` and logs `TIMED_OUT`.
   - Completed batches write `OPEN_POS_TELEMETRY` linked by the originating `cycleId` and `evaluatedAtMs` to `v2_2_sync.jsonl.gz`.
   - Overflow beyond `maxPerCycle` emits explicit `CAP_TRUNCATED` entries.
3. **Shared rate guard (read-only on `exchanges/http.js`):**
   - Passively reads `isProviderCoolingDown('binance' | 'mexc')` from `../exchanges/http.js` (never mutates main scanner circuit breakers).
   - Tracks `x-mbx-used-weight-1m` (soft cap `1500` via `LIVE_TAPE_V22_BN_WEIGHT_CAP`, `30s` backoff) and HTTP `429`/`418` (`Retry-After` capped `[5s, 300s]`, default `60s` Binance / `30s` MEXC). Per-venue gating only skips the guarded venue.
   - Explicit gaps for non-Binance/non-MEXC venues (`telemetryVenue: null`, `status: '<VENUE>_UNAVAILABLE_OR_UNWIRED'`) — zero Gate/OKX proxy.
4. **Full closed `1m` OHLCV bars + actual MEXC contract format:** `fetchSameVenueOpenTelemetryReadOnly` filters `bar1mOpenTs + 60_000 <= nowMs`, validates finite OHLC, sorts ascending, skips null rows, converts `MAGMAUSDT → MAGMA_USDT`, and labels `fundingProvenance` (`BINANCE_PREMIUM_INDEX_LIVE` vs `MEXC_NOT_FETCHED_IN_LIGHT_POLL`).
5. **Same clock fix caught in `T8`:** `observeVenueHeaders` uses the caller's `nowMs` clock consistently with `checkVenueRateGuard`.

## 3. Verification Results

- **`node --check`** on all 3 patched files: PASS.
- **[test_v3_4_suite.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_4/test_v3_4_suite.mjs) (`12/12 PASS`, temp sandbox removed, zero real network / real writes):**
  - `T1`: Zero `/Users/` imports.
  - `T2`: `5/5` original exports + `v1` body byte-for-byte intact; distinct sibling default dir.
  - `T3`: Default OFF `v1` JSON-identical to `orig`; `0` sibling files created.
  - `T4`: Sibling dir isolates `v2.2`; `v1` dir & `listLiveTapeDays()` untouched.
  - `T5`: Wallet A ledger/decisions identical ON vs OFF under `enableMl: false` **and** `enableMl: true`.
  - `T6`: Actual MEXC kline fixture (`MAGMA_USDT`, closed-bar filter, null row skipped, sorted OHLCV).
  - `T7`: `GATE`/`OKX` explicitly unmapped (`0` proxy calls) + `CAP_TRUNCATED` emitted.
  - `T8`: Rate guard skips on weight `>= 1500`, `429 Retry-After` backoff, and passive `http.js` cooldown.
  - `T9`: Single-flight non-blocking controller (`maxConc=1`, `2` `SKIPPED_IN_FLIGHT`, hard timeout released).
  - `T10`: Independent `syncOpenTradePrices` `SYNC_EXIT` routed to sibling `v2.2` dir linked by `decisionId` (`v1` dir clean).
  - `T11`: Oversized drop, `ENOSPC`, and fetch throw contained (`captureIntegrity.complete === false`).
  - `T12`: Actual `patched/scanner.js` `runScan()` ON/OFF + 2 rapid overlapping slow-fetch (`350ms`) cycles — both snapshots captured in `169ms`, `maxConc=1`, distinct `cycleId`/`decisionId`, `decisionId` persisted in `paper_trades.json`, Gate unmapped, `v1` dir clean.
- **Full existing repo test suite in isolated temp copy** (`package.json`, `src/`, `tests/`, `models/` copied; empty `data/` & fake `HOME`; `v3_4/patched/*` overlaid; no server started):
  - Default OFF (`npm test`, all **`48`** `*.test.js` files): **`178/178 PASS`, `0` fail, `0` skipped, `719ms`**; zero writes to temp `data/` or `fake_home/token_scanner_cache/`.
  - `LIVE_TAPE_VERSION=v2_2` (`node --test tests/paperLogger.test.js`): **`1/1 PASS`**. *(Note: `tests/strongLongAndTape.test.js` tests `v1` `listLiveTapeDays()`/`readLiveTapeDay()` directly and is intended for default `v1` mode.)*

## 4. What Could Not Be Verified

- Live `server.js` startup and `server.js`'s internal `syncOpenTradePrices` timer loop (per constraint, no server started; `runScan()` and exported `syncOpenTradePrices()` were exercised directly).
- Live exchange responses under `v3_4` (all tests used mocks; `GATE` and `OKX` remain unreachable from this host).
- Because `src/exchanges/http.js` and `src/exchanges/binance.js` were intentionally **not** edited, `v3_4`'s rate guard observes `x-mbx-used-weight-1m` only from its **own** Binance telemetry calls plus `exchanges/http.js` cooldown state — it does not inspect headers from the main scanner's Binance requests.
- `v2.2` `liveEval` omits `v1`'s nested `strongLong` / `squeezeSurge15m` / `meanReversionV3` summary objects (stores `decisionId`, `stateCode`, `convictionScore`, `longScore`, `shortScore`, `vetoes`, `quadrant`, `vwapZ`, `tradePlan`).

## 5. Observed Mac Runner (Read-Only, No Env Secrets Read)

- Live daemon: `PID 15868`, `PPID 1497` (`/Applications/Antigravity.app...`), user `tenebrisx`, started `Tue Dec 29 02:37:43 2026`, command `node server.js`, `cwd = /Users/tenebrisx/Downloads/token-scanner`.
- Standalone `v2.1` shadow collector (leave running!): `PID 8711`, `PPID 1497`, started `Tue Dec 29 07:10:05 2026`.
- `~/Library/LaunchAgents/`: no matching `token`/`scanner` plist found.

## 6. Safe Deployment, Restart & Rollback Instructions (For Dot)

```bash
cd /Users/tenebrisx/Downloads/token-scanner

# 1. Verify untouched base hashes + v3_4 patched hashes before copying
shasum -a 256 src/engine/liveTape.js src/backtest/paperLogger.js src/engine/scanner.js \
  research/vanilla_timing_lab/v3_4/patched/liveTape.js \
  research/vanilla_timing_lab/v3_4/patched/paperLogger.js \
  research/vanilla_timing_lab/v3_4/patched/scanner.js

# 2. Backup originals (never delete/overwrite existing live_tape logs!)
mkdir -p /tmp/pre_v34_backup && \
  cp src/engine/liveTape.js src/backtest/paperLogger.js src/engine/scanner.js /tmp/pre_v34_backup/

# 3. Install the 3 patched files (preserve existing permissions)
cp research/vanilla_timing_lab/v3_4/patched/liveTape.js src/engine/liveTape.js
cp research/vanilla_timing_lab/v3_4/patched/paperLogger.js src/backtest/paperLogger.js
cp research/vanilla_timing_lab/v3_4/patched/scanner.js src/engine/scanner.js

# 4. Restart ONLY PID 15868 (do NOT touch PID 8711!) with recording-only env vars
#    First capture any existing server launch flags/env privately in your own shell,
#    then send SIGTERM to 15868 (confirm it exited cleanly), and start from cwd:
#    LIVE_TAPE_VERSION=v2_2 LIVE_TAPE_V22_DIR="$HOME/token_scanner_cache/live_tape_v2_2" node server.js
#    (Defaults to ~/token_scanner_cache/live_tape_v2_2 even if LIVE_TAPE_V22_DIR is omitted.)

# 5. Verify after 1–2 scan cycles:
#    - ~/token_scanner_cache/live_tape_v2_2/YYYY-MM-DD.v2_2.jsonl.gz growing
#    - ~/token_scanner_cache/live_tape/ old YYYY-MM-DD.jsonl.gz untouched (no *.v2_2* files)
#    - data_quality_gaps.jsonl absent or expected
#    - PID 8711 still running unchanged

# 6. Instant rollback (either env-only or full file restore):
#    a) Env-only: restart node server.js WITHOUT LIVE_TAPE_VERSION=v2_2 (reverts to byte-exact v1)
#    b) Full file restore: copy /tmp/pre_v34_backup/*.js back into src/ and restart node server.js
```
