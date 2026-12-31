# Oracle migration — 2026-12-29 03:54 AST

**Provisioned/staged, not cut over.** The live paper ledger on the Mac remains authoritative. Do not run both copies of the exact same paper portfolio or upload stale data over a newer cloud ledger.

- Exact working checkout: `/Users/tenebrisx/Downloads/token-scanner` (HEAD `5bde50b` + uncommitted state as captured). No existing strategy/source changes or commits made.
- OCI home region US East Ashburn; `token-scanner-paper`, `VM.Standard.E2.1.Micro`, Oracle Linux 9.8, x86_64. A1 capacity was rejected in AD1/2/3. The 47 GB boot volume is explicitly labeled Always Free; 200 GB free quota was unused before creation. No paid upgrade, no extra attached blocks, no public application port. Default inbound SSH only, key file kept on Mac with 0600 permissions.
- Host `129.158.192.135`, user `opc`; SSH access verified. Node v22.24.0 verified using official SHA-256 checksums, installed in user directory.
- Exact runtime and paper data staged at `/home/opc/token-scanner`; 287 runtime files matched SHA-256 and 28 primary JSON files validated. 1,833 live-cache files in `/home/opc/token_scanner_cache` matched hashes; macro history, ML dataset, live tape, daily audits retained. Original archives remain on Mac. Local backup under this folder.
- Local 178/178 tests and remote 178/178 tests passed. Isolated remote copy smoke-tested HTTP 200 (loopback with background scanning disabled). Not a live load test; VM kernel reports ~498 MiB RAM plus ~497 MiB swap.
- Oracle connectivity verified: Binance futures ping and BTCUSDT ticker both HTTP 451; MEXC spot/perp HTTP 200, Gate HTTP 200, OKX HTTP 200. Mac also returned 451 at test time. Do not substitute venues silently: several shadow wallets directly require Binance and use its ticker/metrics.
- `token-scanner.service` installed and verified, intentionally DISABLED/INACTIVE. Its preflight refuses start without required Binance futures HTTP 200. No new ledger writer running. `Oracle status.command` runs a read-only remote status diagnostic. `Oracle dashboard.command` opens an SSH tunnel only after service is running; private local port 3042 avoids conflicting with the Mac's current 3040.

## Cutover checklist
1. Require direct working required public exchange endpoints and confirm sufficient sustained memory/CPU/timing. Do not bypass geographic restrictions.
2. Confirm the latest original working tree and complete ledger/cache paths; pause the exact local service gracefully only when the destination is ready, ensure no other writer, make a final consistent backup and transmit the latest runtime/data/cache. Verify manifests again.
3. Enable/start systemd, check fresh live scans and ledger counts, verify all required feeds, check disk and memory, ensure reboot restart and private SSH tunnel. On failure, stop cloud service before restoring Mac from authoritative copy. Never reset wallets or merge divergent trades blindly.
