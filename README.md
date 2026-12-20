# AutoArb

Live-capable Arbitrum DEX arbitrage using Balancer V2 flash loans, Uniswap V3 and Algebra-compatible routers.

**No profit is guaranteed.** Arbitrage can lose money through gas, price movement, MEV, liquidity changes, token behavior, RPC delay and failed transactions.

## Implemented first stage
- Solidity 0.8.24 Balancer V2 flash-loan executor.
- Owner-only trade initiation and administration.
- Explicit router allowlist.
- Independent fee tier for each Uniswap V3 leg; Algebra-compatible router support.
- Atomic two-leg execution; transaction reverts unless principal, actual Balancer fee and configured minimum profit are covered.
- Uses only the intermediate tokens received by the current first swap, not any pre-existing contract balance.
- Pause switch, short deadline, ownership transfer and owner token rescue.
- No credentials or private keys in source control.

## Live deployment path
1. Compile and review the contract.
2. Run unit, fork and adversarial tests against Arbitrum One state.
3. Deploy from a dedicated wallet and verify deployed bytecode and owner.
4. Approve only verified router addresses.
5. Configure token pairs, pool fees, max trade size, min profit and gas ceilings.
6. Connect the live Arbitrum event scanner and quote engine.
7. Enable transaction submission only after off-chain net-profit checks and on-chain minimum-profit enforcement agree.

The `LIVE_TRADING_ENABLED` interlock defaults to false while the contract is being compiled, tested and deployed. The target operating mode is live execution, not paper trading; this interlock prevents accidental submission to an unreviewed or undeployed contract.

## Setup
Node.js 20+:
```bash
npm install
cp .env.example .env
# Fill ARB_RPC_URL and a dedicated PRIVATE_KEY locally.
npm run compile
npm test
```

Never paste private keys into GitHub, chat or screenshots. Use a dedicated wallet with a strict balance limit.

## Risk and audit notes
The upstream repository is a starting reference, not a security audit. Quoted spread and gas calculations are not proof of net profitability. External gas is paid by the submitting wallet and must be included by the off-chain execution engine. Independent smart-contract review and Arbitrum fork testing are required before exposing live funds.
