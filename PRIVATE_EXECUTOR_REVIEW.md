# Private transaction executor security review

## Review status

Internal pre-review only. No independent third-party audit has been performed. This file is a review scope and known-limitations register, not an audit certificate or production-readiness claim.

## Scope

The isolated Arbitrum One submitter signs locally and submits raw transactions only to the official direct sequencer endpoint. The simulation controller calls `eth_call` and `eth_estimateGas` before invoking the submitter. The controller and executor both pin the destination to an explicitly supplied AutoArb contract address.

## Implemented controls

- HTTPS endpoint is restricted to the exact `arb1-sequencer.arbitrum.io/rpc` hostname/path. No public broadcast fallback.
- Uses a separate read RPC only for chain ID, balance, pending nonce, gas pricing and receipt polling.
- Checks Arbitrum One chain ID 42161.
- Requires explicit `LIVE_TRADING_ENABLED=true` plus per-session `AUTOARB_PRIVATE_TX_APPROVED=I_AUTHORIZE_THIS_TRANSACTION`.
- Requires a pinned AutoArb destination address; rejects other targets at both controller and executor layers.
- Checks burner reserve plus maximum transaction gas exposure and value before signing.
- Applies a hard gas limit cap and blocks concurrent calls in the process.
- Verifies the sequencer-returned hash against the locally signed transaction hash.
- Waits for a mined receipt and sends every receipt status to the breaker.
- Persists breaker latch and consecutive revert count using atomic JSON replacement. Corrupt persisted state fails closed.
- Three consecutive status-0 receipts halt subsequent execution; a status-1 receipt resets the revert counter.
- Submission ambiguity, receipt timeout and receipt-monitor failures trip the breaker. There is no automatic retry or public fallback.
- Does not log or persist private keys or signed raw transactions.

## Known limitations / required independent review

1. **Direct sequencer is not private order flow.** It is a public, direct-to-sequencer submission endpoint. It bypasses the load balancer; it does not promise confidentiality, ordering guarantees, inclusion, or MEV protection.
2. **Persistent latch storage requires operational protection.** Default path is `logs/private-executor-breaker.json`; production must mount a durable, access-controlled volume and ensure only one executor process uses a given wallet/state file. Deleting or rolling back that file can reset the off-chain latch.
3. **No cross-process nonce lock.** The executor prevents concurrent submissions only within one process. A single wallet must not be used by another bot, process, or operator while this executor is active.
4. **No recovery automation for unknown submissions.** If a submission response or receipt is ambiguous, the breaker stays open for manual nonce/receipt reconciliation. This is intentionally conservative.
5. **Contract authorization must be reviewed.** The caller still supplies calldata to the pinned contract. An independent reviewer must verify the AutoArb contract's owner/role restrictions, pause behavior, router allowlist, token handling, and trade validation.
6. **No automatic on-chain pause.** The breaker prevents this executor from submitting subsequent transactions. It does not call an on-chain pause function.
7. **No third-party audit.** No independent security firm has reviewed this code yet.

## Required reviewer test matrix

- Confirm direct sequencer endpoint method support and behavior on Arbitrum One.
- Validate chain-ID, signer identity, target pinning and calldata authorization.
- Test maximum fee exposure, reserve checks, fee-data edge cases and nonce collisions.
- Test concurrent processes and stale/rolled-back breaker state.
- Test timeout after sequencer admission and receipt absence; verify no duplicate send.
- Test status-0 receipts and three-revert latch persistence across process restart.
- Test low post-receipt balance and corrupted state file.
- Test simulation revert, gas-estimation revert and state changes between simulation and inclusion.
- Review contract callback authentication, reentrancy, token transfer behavior, flash-loan repayment, router allowlisting and pause controls.
- Review deployment/configuration secrets and operational key custody.
- Produce a signed written report with findings severity, reproducible evidence, remediation and retest.

## Release gates

- [ ] Independent smart-contract and executor review completed by a named external reviewer.
- [ ] All critical/high findings fixed and retested.
- [ ] Durable state volume and single-wallet process controls documented.
- [ ] Arbitrum Sepolia transaction lifecycle test completed with a funded test account.
- [ ] Separate explicit approval for any mainnet live execution.
