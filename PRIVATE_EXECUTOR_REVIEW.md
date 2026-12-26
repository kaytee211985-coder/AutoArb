# Private transaction executor security review

## Scope

This module is an isolated Arbitrum One raw-transaction submitter. It is not a strategy engine and does not build arbitrary calldata. The caller must supply a transaction already constructed and simulated by the existing execution pipeline.

## Security properties

- Strictly permits only HTTPS `arb1-sequencer.arbitrum.io/rpc`; no configurable public RPC fallback.
- Uses a separate read RPC only for chain ID, balance, pending nonce, gas pricing and receipt polling.
- Signs locally and submits only the signed raw transaction to the sequencer endpoint.
- Requires both `LIVE_TRADING_ENABLED=true` and explicit per-session `AUTOARB_PRIVATE_TX_APPROVED=I_AUTHORIZE_THIS_TRANSACTION`.
- Checks Arbitrum One chain ID 42161, burner ETH reserve and a hard gas-limit cap before signing.
- On a submission error, receipt timeout or receipt-monitor failure, opens the breaker and never retries or falls back. This handles ambiguous "accepted but response lost" states conservatively.
- Records every mined receipt in the shared breaker. Three consecutive status-0 receipts halt subsequent execution; a status-1 receipt resets the revert counter.
- Rechecks burner balance after the receipt.
- Does not print or persist private keys or raw signed transactions.

## Important limitations

- The direct sequencer endpoint is not a cryptographic private-orderflow guarantee and does not guarantee ordering, inclusion or protection from sequencer-level ordering.
- The private endpoint's RPC support and behavior must be verified against current Arbitrum documentation before production use.
- This module is not yet integrated with a strategy runner that creates and simulates transactions. The interface is deliberately narrow: `execute({ transaction })`.
- A provider receipt poll is subject to the read RPC's availability and consistency.
- There is no nonce-replacement, retry, cancellation or public fallback logic by design.
- No independent third-party audit has been performed. This document is an internal review checklist, not a claim of independent review.

## Review required before enabling

- [ ] Independent reviewer inspects endpoint support and raw transaction submission.
- [ ] Review chain-ID, nonce race and gas-fee behavior.
- [ ] Test ambiguous submission timeout after sequencer acceptance.
- [ ] Test status-0 receipt and 3-revert breaker trip.
- [ ] Test post-transaction low-balance trip.
- [ ] Test endpoint outage; confirm no fallback/retry.
- [ ] Test owner-only contract controls and contract-side pause independently.
- [ ] Keep live flags disabled until review and a separate explicit approval.
