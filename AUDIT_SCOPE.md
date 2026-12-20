# AutoArb — Independent Smart-Contract Audit Scope

## Engagement objective

Obtain an independent security assessment of the AutoArb flash-loan arbitrage executor before any mainnet deployment or live trading. This document is an audit brief, not an audit report or a claim that the system is secure.

## Target environment

- Chain: Arbitrum One (chain ID 42161)
- Loan source: Balancer V2 Vault
- Loan asset: WETH
- Intermediate asset: Circle-native USDC
- DEX candidates enabled for read-only scanning: Uniswap V3 and Camelot V3 (Algebra V1.9)
- Solidity compiler: 0.8.24
- Executor: `contracts/AutoArb.sol`

## In-scope components

1. Balancer V2 flash-loan initiation and `receiveFlashLoan` callback validation.
2. Active-trade hash, expected token/amount binding and single-use callback state.
3. Reentrancy protection, owner-only functions, pause controls, router allowlist and loan caps.
4. Uniswap SwapRouter02 and Camelot Algebra V1.9 router ABI compatibility.
5. ERC-20 approval/transfer handling, non-standard return values, fee-on-transfer, rebasing and malicious-token behavior.
6. Both swap legs' minimum-output checks, repayment, fee accounting and profit distribution.
7. Deadline handling, failure atomicity, rescue/ownership controls and denial-of-service paths.
8. Off-chain transaction construction and simulation boundaries in `src/execution-controller.js`.

## Current evidence and limitations

- Read-only Arbitrum RPC checks have returned forward and reverse WETH/USDC quotes for Uniswap V3 and Camelot V3.
- Deployed router bytecode contains the expected `exactInputSingle` selectors: Uniswap `0x04e45aaf`; Camelot `0xbc651188`.
- Camelot router factory and wrapped-native-token getters match the configured deployment.
- The Arbitrum fork suite passed 23 tests. It includes a successful mock-router Balancer flash-loan round trip and a real Uniswap-to-Camelot two-router execution that reaches the minimum-profit guard and intentionally reverts. It also tests malformed callback arrays, wrong token/amount, reentrancy/admin reentry, no-return and fee-on-transfer tokens, pause, router allowlist, loan cap, zero output, slippage/profit and deadline failures.
- The real-router fork test proves both router calls accept the executor's calldata under forked state, but the tested route is loss-making and intentionally reverts. It does not demonstrate a profitable real route.
- The main Hardhat 2 branch still has 51 npm advisories including 9 high. A separate Hardhat 3 migration branch currently reports zero npm audit findings on the last completed audit run, but its Arbitrum fork compatibility and final lockfile must pass before merge.
- The source has not yet received an independent audit.

## Required auditor deliverables

- Written report with severity-ranked findings and affected source locations.
- Reproducible proof-of-concept tests for each exploitable finding.
- Review of economic/MEV and transaction-ordering assumptions, not only Solidity coding patterns.
- Explicit assessment of callback authorization, router compatibility and token assumptions.
- Recommended remediations and retest of fixes.
- Final sign-off statement identifying the exact commit hash and deployment assumptions reviewed.

## Release restrictions

- No mainnet deployment is authorized by this brief.
- No live transaction submission is authorized.
- Keep `LIVE_TRADING_ENABLED=false`.
- Do not request or receive wallet private keys, seed phrases or signing credentials.
- Audit the final release commit, not an earlier draft. Any material code change after review requires auditor approval or a follow-up review.
