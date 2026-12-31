# Offline Post-Pilot Data Quality Audit (`fresh_data_pilot_qc`, v2 Hardened)

> **Strictly offline, read-only, engineering data-quality & admissibility tool.**
> **NO** strategy scoring, **NO** PnL, **NO** signal evaluation, **NO** parameter tuning, **NO** new models, **NO** network calls, **NO** writes inside the pilot run directory, **NO** live pilot interaction.

## Files
- `ADMISSIBILITY_RULES_V1.json` — Original v1 rules (preserved unchanged, SHA-256 `9ff1aed4...`).
- `ADMISSIBILITY_RULES_V2.json` — Active v2 hardened rules enforcing:
  - **Per-symbol, per-minute causal co-occurrence** for `LONG_R4_H3_E1` (15 closed `KLINE_1M` bars with `takerBuyBase` and causal receipt, `>=14/15` complete both-side `±0.2%`/`±1%` `BOOK_BAND_1M`, fresh as-of `OI_5M` pair at `execTs-5m` & `execTs-20m` with `oiUnit='BASE_TOKEN_AND_USDT'` and `recvMs<=execTs`, simultaneous `BTCUSDT` macro closed bar, and same-symbol verified `FUNDING_SETTLE` gap `<=10h`). Also emits `SHORT_R6_H3_FEATURE_NOTE` (`>=12/15` + simultaneous `MARK_INDEX_PREM_1M`). Pilot size (`12` sym / `<=24h`) can only reach `DATA_FEASIBLE_ONLY_NOT_STAT_PROMOTABLE`, never statistical promotion.
  - **Per-venue, per-native-symbol, per-in-window-settlement causal co-occurrence** for `FUNDING_CLOCK_V1`: actual in-window `FUNDING_SETTLE` (`fundingTimeMs>=startMs`, exact `markPrice>0` with `markPricePresent===true`, valid rate), pre-settlement announced rate + matching `nextFundingTsMs` + valid cadence provenance received at `<=fundingTimeMs-2m` (age `<=60s`), pre-settlement eligible `BBO_1M` (`staleNoUpdateInMin===false`, USD size, `eventTsMs & receiptWallMs < fundingTimeMs`), and **separately verified per-venue `CLOCK_CHECK`** (`|offsetMs|<=250ms` and `|offsetMs|+rttMs/2<=250ms`). **Never** borrows Binance's clock for OKX/Bybit/Gate; **never** uses post-settlement prices or backfill-only settlements. Unknown is always `BLOCKED`.
- `lib/qc_core.mjs` — Streaming validator & constant-memory aggregator enforcing `STOP_STATUS.finalManifestBytes/finalManifestSha256` parity, exact contiguous `block_manifest.jsonl` index/duplicate/hash/`rawBytes`/`rawSha256`/`recordCount` parity, single-segment non-symlink realpath containment, orphan parity, and `<=64 MB` heap / `<=128 MB` RSS.
- `audit_pilot.mjs` — Offline CLI resolving realpaths and ancestor symlinks to refuse any `--out` targeting inside `--run-dir`, and deferring cleanly under host pressure.
- `test_pilot_qc.mjs` — Adversarial tiny synthetic fixture suite (zero network, zero live pilot reads).

## Run Instructions — ONLY After Finite Pilot Stops Cleanly
Wait until `PID 55030` has exited, `pilot.lock` is gone, and `STOP_STATUS.json` + `FINAL_MANIFEST.json` exist, with healthy headroom (`>10 GiB` disk, `>=30%` mem, `>=1 GiB` swap):
```bash
node /Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/fresh_data_pilot_qc/audit_pilot.mjs \
  --run-dir /Users/tenebrisx/token_scanner_fresh_pilot_24h/pilot_24h_20261229T2308Z_a1 \
  --out /Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/fresh_data_pilot_qc/qc_report_pilot_24h_a1.json
```
Exit codes: `0` = integral QC complete, `3` = rejected preflight or QC issues found, `4` = refused write inside `runDir` (including symlinks), `5` = deferred for host resource pressure.
