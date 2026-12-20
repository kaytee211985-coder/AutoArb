# AutoArb Security Review — Engineering Review (Not an Audit)

**Review state:** incomplete; not approved for live execution.  
**Target:** Arbitrum One, WETH/native-USDC, Balancer V2 flash loans.  
**Broadcast/deployment:** disabled by default. No wallet secret is stored in the repository.

## Changes made in this review pass

- Corrected the Uniswap router interface to the documented SwapRouter02 exactInputSingle tuple (no deadline member). The executor checks the deadline before routing.
- Added independent, non-zero minimum output values for both swap legs. The previous hard-coded 1 minimums are removed.
- Kept Ramses, SushiSwap and Uniswap V4 disabled; enabled Camelot V3 only after live Arbitrum RPC calls returned a WETH/USDC quote and the deployed router selector and immutable factory/WETH bindings matched published ABI data.
- Added a read-only RPC verifier and a Hardhat Arbitrum fork test for the Balancer Vault fee view, Uniswap V3 pool lookup, QuoterV2 call and router bytecode.
- Added a transaction calldata builder and read-only simulation helper. The broadcast method deliberately throws even if environment gates are set; broadcasting is not implemented in this release.

## Findings and required remediation

### Critical / blocking

1. **Bidirectional RPC verification and exact router ABI test still in CI.** Forward WETH-to-USDC quotes have passed on Uniswap V3 and Camelot V3. The updated CI additionally verifies reverse quotes and checks selectors in deployed runtime bytecode.
2. **Second venue enabled after RPC verification, but full route execution remains unproven.** Uniswap V3 and Camelot V3 have both returned live Arbitrum WETH/USDC quotes; their deployed router bytecode contains the expected `exactInputSingle` selectors (`0x04e45aaf` and `0xbc651188`), and Camelot's `factory()` / `WNativeToken()` bindings match the configured deployments. The verifier is being extended to check both quote directions. The executor still needs a complete fork round-trip test using actual venue router contracts before any live route is approved.
3. **No complete fork execution test.** Current fork tests are read-only. They do not deploy the executor into a fork, impersonate or fund a test owner, execute a Balancer flash loan, or assert full two-leg repayment/profit behavior.
4. **No independent security audit.** This source has not been audited by a professional smart-contract security firm. Do not fund or use it for live trading.
5. **Dependency advisories remain.** The latest recorded `npm audit` reported 51 advisories (including 9 high severity). Non-breaking `npm audit fix` did not remove the high-severity findings; the audit output identifies Hardhat 3 / toolbox migration as a breaking-change path. Do not suppress this finding or treat a passing compile as remediation.

### High

- The router allowlist is owner-controlled. Protect ownership with a multisig/timelock before any deployment; use a dedicated wallet and strict router/token allowlists.
- The contract trusts configured router addresses and adapter flags. Add per-router adapter/version metadata and tests proving each exact deployed router ABI.
- Callback state binding is now implemented: active trade hash, expected loan token/amount, and a single-use callback flag. This still requires the full fork test to pass and independent review.
- Add token behavior tests for non-standard ERC-20 return values, fee-on-transfer tokens, rebasing tokens and malicious callbacks. Restrict supported assets to audited standard tokens.
- Add an executor-level maximum gas / maximum fee policy and transaction-specific simulation. The scanner's configured gas-unit reserve is not a substitute for eth_estimateGas on the exact calldata.
- Add an on-chain deadline and route minimum-output check review against each router's verified source and ABI.

### Medium

- Fork tests have been expanded for unauthorized caller, callback caller/session checks, nested execution and admin reentry, no-return ERC-20s, fee-on-transfer rejection, first- and second-leg minimums, minimum profit and expired deadlines. Remaining tests should cover pause state, router approval/loan cap, wrong callback token/amount, malformed arrays, zero output, ownership/rescue controls, and token rebase/malicious behavior.
- Add monitoring for reverted trades, failed quotes, stale blocks, RPC disagreement and unusual gas conditions.
- Pin dependencies with a lockfile and review transitive dependency advisories.
- Consider a circuit breaker based on stale quote age, block number drift and maximum quote-to-execution delay.

## Release gates

A release is blocked until all are true:

- CI install, unit tests and Solidity compile pass.
- `npm audit` has no unresolved high-severity advisories, or every remaining advisory is documented with a reviewed mitigation and approved exception.
- Read-only Arbitrum RPC checks pass for every enabled DEX, including a successful pool lookup and quote.
- Exact deployed router ABI compatibility is confirmed for each enabled router.
- A full Arbitrum fork test deploys the executor and exercises a successful flash-loan round trip plus all expected reverts.
- Independent review resolves all critical/high findings.
- A human explicitly authorizes deployment and, separately, any live transaction execution.

## Safety defaults

- LIVE_TRADING_ENABLED=false
- No private key in chat, source code, or committed files.
- No deployment or transaction broadcast by the current controller.
