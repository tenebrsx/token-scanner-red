# `v3_5` Final Recording-Only Handoff (Ready for Dot's Verification & Deployment)

**Status:** **ISOLATED LAB ONLY — NOT DEPLOYED / NO RESTART PERFORMED.** `v3_4/`, `v3_3/`, production `src/`, `PID 15868`, `PID 8711`, ledgers, weights, and `C1`/`C2` are completely untouched. Zero extra feature additions.

## 1. Exact File List & SHA-256 Hashes

| Role | Path | SHA-256 |
| --- | --- | --- |
| Prod base (unchanged) | `src/engine/liveTape.js` | `e6bd8a383fcc93992339144d8bf5e40061bf189a4dd96f6ad74a082e64911462` |
| Prod base (unchanged) | `src/backtest/paperLogger.js` | `5343dcff668912046bdffe172fb59996332780e8f3c983076ab376e5fc57d012` |
| Prod base (unchanged) | `src/engine/scanner.js` | `5491671f91d0685480a0470cfed6ecf1616bb38e2e330515c4dfb5e1f7788299` |
| `v3_5` patched target | [liveTape.js](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_5/patched/liveTape.js) → `src/engine/liveTape.js` | `fa3415d9bbb2497bfab6f3218e26944c0c309cac1706f0d760e6f11ecbb6b776` |
| `v3_5` patched target | [paperLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_5/patched/paperLogger.js) → `src/backtest/paperLogger.js` | `8dce9762eeebe98e4b1f7adc87c747b9d1084f82633321c444bfecd9ca91a681` |
| `v3_5` patched target | [scanner.js](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_5/patched/scanner.js) → `src/engine/scanner.js` | `efd539ff771a905220e0df7a4e7ea7954557507b22ee7a7bf23d754d494c503e` |
| Unified diff (`894` lines) | [PROPOSED_CHANGES.diff](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_5/PROPOSED_CHANGES.diff) | `45db814782ff05a298f606fcd63c485e87f7e1c2fa6dd7fe9a587f7e8d7e5b4` |
| Test suite (`T1`–`T16`) | [test_v3_5_suite.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_5/test_v3_5_suite.mjs) | `3b82c34f400ea31237a8111eb7687313bed15c1574c90793cd364abb3de0a66f` |

- Dry-run `patch -p0 < PROPOSED_CHANGES.diff` against copies of `src/*` reproduced all 3 patched files byte-for-byte (`PATCH_BYTE_EXACT_OK`).
- `frozen_manifest.json`: **`49/49` verified**.

## 2. Targeted Fixes Applied in `v3_5`

1. **Telemetry hard timeout lock & batch `AbortController`:**
   - Removed `Promise.race` premature lock release in `createV22TelemetryController`.
   - Each batch creates a batch `AbortController`, sets `deadlineTimer` to abort on `hardDeadlineMs` (`4500ms`) and log `TELEMETRY_STATUS: TIMED_OUT` (`lockHeldUntilSettled: true`).
   - `fetchSameVenueOpenTelemetryReadOnly` checks `signal?.aborted` **before each subsequent trade** (emitting `ABORTED_BATCH_DEADLINE`, `0` further HTTP calls) and passes `AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])` to every Binance/MEXC request (Node `v20.15.0` native `AbortSignal.any` confirmed).
   - `inFlight` is held **until the actual `work` promise settles** (`.finally()`). Non-cooperative hung work fails closed for telemetry (`SKIPPED_IN_FLIGHT`, `timedOutActive: true`, `maxActualConcurrent = 1`, snapshots continue unblocked) and logs `LATE_SETTLED_AFTER_TIMEOUT` rather than bogus `COMPLETED`.
2. **Live `v1` consumers found → `v1` writes preserved unchanged + full nested readouts in `v2.2`:**
   - Active production readers of `DEFAULT_LIVE_TAPE_DIR` (`~/token_scanner_cache/live_tape`):
     - `server.js:33,77,318` (status endpoint `liveTape: tapeFiles`)
     - `src/engine/dailyAudit.js:10,239-243` (flags `WARN` if `newestAgeMin > 15` or missing)
     - `src/engine/indicatorMonitor.js:12,357,361,374` (`listLiveTapeDays`)
     - `src/backtest/replayLiveTape.js:13-46` (`readLiveTapeDay`, `hydrateTapeSnapshot`)
   - `recordLiveTapeCycle` is now **100% pure untouched `v1` byte-for-byte** (only `+2` imports at lines 12/14). `scanner.js` keeps `recordLiveTapeCycle(...)` running unconditionally and invokes new `recordLiveTapeV22Cycle(...)` alongside it when `LIVE_TAPE_VERSION=v2_2`.
   - `v2.2` `liveEval` now includes full `v1` nested readouts: `strongLong` (`trend5L`, `v3Combo`), `squeezeSurge15m` (`enter`, `score`, `tier75`, `fundNegUw20`), and `meanReversionV3` (`stage`, `reason`).
3. **Quantified disk usage & non-destructive `5 GiB` warning:**
   - Current `/dev/disk3s5` free space (`df -h ~/token_scanner_cache`): **`12 GiB` free (`188Gi / 228Gi`, `94%` used)**.
   - Streaming benchmark on real `2026-12-28.jsonl.gz` (`7,535` cycles, `200`-cycle stratified sample):
     - Continuing `v1`: **`151.80 MiB/day`** actual (`21,937 B/cycle` avg gz).
     - Added `v2.2` w/ nested readouts at `10` OB levels: **`162.44 MiB/day`** (`22,605 B/cycle`, `1.030×` `v1`).
     - Added `v2.2` at `20` OB levels (est. `+1 KiB gz/cycle` from Round 4B): **`~169.79 MiB/day`** added (**`~321.59 MiB/day` combined** → reaches `5 GiB` warning in **~`22` days** assuming no other disk growth).
   - `createV22TapeWriter` uses native `fs.statfs()` (throttled every `5m`) to warn and append `DISK_LOW_SPACE_WARNING` to `data_quality_gaps.jsonl` when free bytes `< 5 GiB` (`diskLowSpaceWarning: true`, `diskFreeBytes`, `complete` unaffected). **Never deletes or rotates any data.**

## 3. Verification Counts

- **[test_v3_5_suite.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_5/test_v3_5_suite.mjs): `15/15 PASS` (`T1`–`T16`)** — includes:
  - `T13`: Non-cooperative hard timeout holds lock until settled (`maxActualConc=1`, `0` overlap, `timedOutActive=true`, `LATE_SETTLED_AFTER_TIMEOUT`, `completed=0`).
  - `T14`: Batch `AbortController` propagates `AbortSignal.any`, stops trades 2–3 (`2` calls only for trade 1, remaining tagged `ABORTED_BATCH_DEADLINE`).
  - `T12/T15`: Actual `patched/scanner.js` `runScan()` preserves **continuing `v1` writes** + separate `v2.2` sibling file w/ nested `strongLong`/`squeezeSurge15m`/`meanReversionV3` (`157ms` non-blocking across 2 rapid cycles, `maxConc=1`).
  - `T16`: `<5 GiB` warning fires & logs `DISK_LOW_SPACE_WARNING` with `0` deletion.
- **Full `48`-file existing repo suite** in isolated temp copy (`v3_5/patched/*` overlaid, empty `data/`, fake `HOME`, no server started):
  - Default OFF (`npm test`): **`178/178 PASS`, `0` fail, `0` skipped (`671ms`)**.
  - `LIVE_TAPE_VERSION=v2_2` ON (`tests/strongLongAndTape.test.js` + `tests/paperLogger.test.js`): **`3/3 PASS`**!

## 4. Deploy / Restart / Rollback (For Dot — `PID 15868` Only; Keep `PID 8711` Running)

Same procedure as `v3_4`, copying `v3_5/patched/*.js` into `src/` after backing up originals to `/tmp/pre_v35_backup/`, verifying the SHA-256 hashes above, restarting only `PID 15868` (`cwd = /Users/tenebrisx/Downloads/token-scanner`, `PPID 1497`, no LaunchAgent) with `LIVE_TAPE_VERSION=v2_2` (defaults to `~/token_scanner_cache/live_tape_v2_2`), and confirming **both** `~/token_scanner_cache/live_tape/YYYY-MM-DD.jsonl.gz` and `~/token_scanner_cache/live_tape_v2_2/YYYY-MM-DD.v2_2.jsonl.gz` advance. Rollback: restart without `LIVE_TAPE_VERSION=v2_2` (or restore `/tmp/pre_v35_backup/*.js`).
