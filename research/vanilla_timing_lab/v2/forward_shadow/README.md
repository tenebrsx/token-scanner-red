# Standalone Read-Only Forward Shadow Collector (`STRONG_LONG` Round 2)

Strictly isolated inside `research/vanilla_timing_lab/v2/forward_shadow/`.
- **NO** API keys, **NO** real orders, **NO** public ports, **NO** Telegram alerts, **NO** writes to `main`, `src/`, `data/`, or any live ledger.
- **NO** interaction with or disruption to live daemon (`node server.js`) or Northflank.
- **Read-only public Binance USDT-M Futures (`fapi.binance.com`)** endpoints only.
- Verifies SHA-256 of frozen `src/engine/stateMachine.js`, `src/engine/microstructure.js`, `src/config.js`, and `src/backtest/shadowWalletResMom.js` against `../../frozen_manifest.json` on startup.
- Checks `x-mbx-used-weight-1m` on every HTTP response; aborts/throttles cleanly above `1800 / 2400` rather than risking production rate budget or silently shrinking the universe!
- Zero synthetic backfill. Logs every trigger, missing input flag, unique episode marker, actual wall-clock observation time, and `1m` fill/settlement/exit trace (`SL` before `TP`, `0.40%` RT + `2.0%` SL overshoot).
- Promotion gate: **>= 100 closed shadow trades per viable arm** with meaningful regime coverage before any verdict.
