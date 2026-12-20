# AutoArb Security Review — Engineering Review (Not an Audit)

**Review state:** incomplete; not approved for live execution.  
**Target:** Arbitrum One, WETH/native-USDC, Balancer V2 flash loans.  
**Broadcast/deployment:** disabled by default. No wallet secret is stored in the repository.

## Latest CI evidence

- GitHub Actions run `50602848194` completed successfully for commit `e8a19481345788a985ad0c82c59f0a3dbf709080`.
- Unit tests: 10 passed.
- Solidity compilation: passed (12 Solidity files).
- Arbitrum One live RPC venue verification: Uniswap V3 and Camelot V3 passed forward and reverse WETH/USDC quotes and router selector checks.
- Arbitrum fork tests: 23 passed, including a full simulated Balancer flash-loan callback that executes the actual Uniswap SwapRouter02 buy leg and Camelot Algebra V1.9 sell leg, then intentionally reverts at the minimum-profit guard. Additional tests cover malformed callback arrays, wrong callback token/amount, reentrancy/admin reentry, non-standard token behavior, pause/allowlist/loan-cap guards and zero-output failure.
- Main's legacy Hardhat 2 dependency audit remains blocked: 51 advisories, including 9 high severity. A separate Hardhat 3 migration draft PR has reduced this to zero high-severity advisories (3 low remain on the last completed audit run); its fork suite still needs to pass before merge.

## Changes made in this review pass

- Corrected the Uniswap router interface to the documented SwapRouter02 exactInputSingle tuple (no deadline member). The executor checks the deadline before routing.
- Added independent, non-zero minimum output values for both swap legs. The previous hard-coded 1 minimums are removed.
- Kept Ramses, SushiSwap and Uniswap V4 disabled; enabled Camelot V3 only after live Arbitrum RPC calls returned a WETH/USDC quote and the deployed router selector and immutable factory/WETH bindings matched published ABI data.
- Added a read-only RPC verifier and a Hardhat Arbitrum fork test for the Balancer Vault fee view, Uniswap V3 pool lookup, QuoterV2 call and router bytecode.
- Added a transaction calldata builder and read-only simulation helper. The broadcast method deliberately throws even if environment gates are set; broadcasting is not implemented in this release.

## Findings and required remediation

### Critical / blocking

1. **RPC quote and router-selector checks passed.** CI confirmed both forward and reverse WETH/USDC quotes for Uniswap V3 and Camelot V3 on Arbitrum One. It verified deployed router bytecode contains Uniswap SwapRouter02 `exactInputSingle` selector `0x04e45aaf` and Camelot Algebra V1.9 selector `0xbc651188`, and checked Camelot's router factory and WNativeToken bindings.
2. **Real-router fork simulation passed, but the route is not profitable.** The test executed both deployed Uniswap SwapRouter02 and Camelot Algebra V1.9 router legs through the actual Balancer flash-loan callback. It reached the final minimum-profit check and reverted as expected. This validates ABI/calldata compatibility under forked state, not a profitable route or live readiness.
3. **Mock-router success and real-router loss-path tests pass.** One test completes a profitable two-router Balancer round trip using controlled mock routers. A separate test executes the real Uniswap/Camelot swap legs on the fork and expects the on-chain minimum-profit guard to revert, so no trade state persists.
4. **No independent security audit.** This source has not been audited by a separate qualified smart-contract security firm. The in-repository engineering review and passing fork tests are not an independent audit. Do not fund or use it for live trading.
5. **Dependency migration is not yet on main.** Main's Hardhat 2 lockfile still reports 51 advisories including 9 high. The isolated Hardhat 3 migration branch reports zero vulnerabilities and passes compile, RPC verification and fork tests. It must be brought up to date with the final main test suite and merged before main's dependency risk is cleared.

### High

- The router allowlist is owner-controlled. Protect ownership with a multisig/timelock before any deployment; use a dedicated wallet and strict router/token allowlists.
- The contract trusts configured router addresses and adapter flags. Add per-router adapter/version metadata and tests proving each exact deployed router ABI.
- Callback state binding is implemented and exercised: active trade hash, expected loan token/amount, single-use callback, malformed arrays, wrong token/amount and unauthorized caller.
- No-return and fee-on-transfer token tests pass, and router reentrancy is exercised. Add explicit rebasing-token and malicious-token callback tests; restrict supported assets to audited standard tokens.
- Add an executor-level maximum gas / maximum fee policy and transaction-specific simulation. The scanner's configured gas-unit reserve is not a substitute for eth_estimateGas on the exact calldata.
- Add an on-chain deadline and route minimum-output check review against each router's verified source and ABI.

### Medium

- Fork tests now cover pause state, router approval/loan cap, wrong callback token/amount, malformed arrays, zero output, no-return and fee-on-transfer tokens, nested execution and admin reentry. Remaining tests should cover ownership/rescue controls and rebasing/malicious token behavior.
- Add monitoring for reverted trades, failed quotes, stale blocks, RPC disagreement and unusual gas conditions.
- Pin dependencies with a lockfile and review transitive dependency advisories.
- Consider a circuit breaker based on stale quote age, block number drift and maximum quote-to-execution delay.

## Release gates

A release is blocked until all are true:

- CI install, unit tests and Solidity compile pass.
- Main must use the tested Hardhat 3 dependency graph with zero npm audit vulnerabilities; the isolated migration branch currently satisfies this, but it is not yet merged.
- Read-only Arbitrum RPC checks pass for every enabled DEX, including a successful pool lookup and quote.
- Exact deployed router ABI compatibility is confirmed for each enabled router.
- Arbitrum fork tests pass both a successful mock-router flash-loan round trip and a real Uniswap/Camelot router round trip that reaches the expected minimum-profit revert. A profitable real-router execution is not demonstrated.
- Independent review resolves all critical/high findings.
- A human explicitly authorizes deployment and, separately, any live transaction execution.

## Safety defaults

- LIVE_TRADING_ENABLED=false
- No private key in chat, source code, or committed files.
- No deployment or transaction broadcast by the current controller.
