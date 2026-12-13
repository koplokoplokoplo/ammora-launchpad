# Debug scripts (one-off diagnostics, not part of the app)

These were written during live debugging sessions (Dec 2026) to probe
the GIWA Sepolia RPC, the Ammora factory scan, and trade history —
e.g. why older launches vanished from Explore, or why a buy failed.
They are kept for reference, not run by the app: nothing in `src/`
or in the kept `scripts/` imports them.

- `check_*.mjs`, `decode_*.mjs`, `diagnose_failed_buy.mjs` — one-off
  reads/decodes of specific launches, trades, and receipts.
- `probe_*.mjs` — RPC probing (multicall batching, name/symbol reads,
  factory scan windows).
- `time_*.mjs` — latency measurements (explorer scan vs multicall).
- `run_ph_check.mjs` — live check of the trade-history stats against
  GVT/GVR history. Note: it imports `/tmp/ph.mjs`, a throwaway copy
  of the stats module — it does not run as-is without that file.

Run outputs (`.out`, `.console`) are not kept — they are regenerable
by re-running the script. Do not add secrets here; these scripts only
read public on-chain data.
