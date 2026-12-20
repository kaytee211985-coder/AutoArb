# AutoArb

Live-targeted Arbitrum One cross-DEX arbitrage project. The repository currently contains a read-only on-chain quote scanner and a flash-loan executor contract draft. **It does not submit trades or deploy contracts automatically.**

## Venue registry

The registry is in `config/dexes.arbitrum.json`.

| Venue | Registry status | Integration |
|---|---|---|
| Uniswap V3 | Enabled | V3 QuoterV2 quote adapter; SwapRouter02 address |
| Camelot V3 | Enabled | Algebra-style quote adapter; Camelot V3 router |
| Ramses V3 | Disabled | Candidate router does not match the configured Uniswap SwapRouter02 selector; requires its own verified adapter |
| Uniswap V4 | Disabled | Separate PoolManager/unlock/callback execution adapter required |
| SushiSwap V3 | Disabled | Router/quoter deployment addresses need primary-source verification |
| SushiSwap V2 | Disabled | Deployment addresses and V2 adapter need verification |

Only enabled venues with router and quoter bytecode are loaded. Disabled venues are intentionally not guessed or called. “All supported” means all currently verified and compatible integrations; it is not a claim that every Arbitrum DEX is already integrated.

Official deployment references:
- Uniswap V3: https://developers.uniswap.org/docs/protocols/v3/deployments/v3-arbitrum-deployments
- Uniswap V4: https://github.com/Uniswap/docs/blob/main/content/protocols/v4/deployments.mdx
- Camelot: https://docs.camelot.exchange/contracts/arbitrum/one-mainnet/
- Ramses: https://docs.ramses.exchange/pages/contract-addresses

## Quote scanner

The scanner compares buy quotes on Uniswap V3 and Camelot V3 with reverse sell quotes on the other venue. It estimates gas using a configurable gas-unit reserve, reads the Balancer flash-loan fee from the Vault's ProtocolFeesCollector, applies a configurable slippage reserve, and reports estimated net WETH-denominated returns. This is still an estimate: the gas reserve is not a route-specific `eth_estimateGas`, and MEV, price movement, actual execution failure and quote staleness are not fully modeled.

Setup with Node.js 20+:

```bash
npm install
cp .env.example .env
cp config/pairs.example.json config/pairs.json
```

Edit `config/pairs.json` with real token contract addresses and appropriate decimals. The example intentionally leaves token addresses blank. Then:

```bash
npm run check:rpc
npm start
```

The scanner requires `ARB_RPC_URL`, verifies chain ID 42161, and checks router/quoter bytecode. It is read-only and does not require a private key.

## Live execution status

- `contracts/AutoArb.sol` is an unaudited executor draft, not approved for mainnet funds.
- The scanner estimates gas from a configurable gas-unit reserve and live RPC gas price, reads Balancer's on-chain flash-loan fee percentage, applies a configurable slippage reserve, and reports estimated net WETH-denominated returns. This is not transaction simulation; MEV, price movement and execution failure remain unmodeled.
- Uniswap V3 and Camelot V3 forward/reverse quote calls and deployed `exactInputSingle` selectors passed read-only Arbitrum RPC checks. Camelot's router `factory()` and `WNativeToken()` bindings also matched. This confirms the published interfaces and quote path, not a completed real-router arbitrage.
- The `LIVE_TRADING_ENABLED` setting remains false by default.
- No contract deployment or trade transaction is performed by this setup.

Latest CI run `50602633545` passed unit tests, Solidity compilation, bidirectional Uniswap/Camelot RPC quote checks, and 23 Arbitrum fork tests, including a real Uniswap-to-Camelot router simulation that reaches the expected minimum-profit revert. The fork suite deploys the executor in a fork and completes a Balancer flash-loan round trip using controlled mock swap routers; it is not a real Uniswap/Camelot route execution test. Remaining release blockers: main-branch dependency audit findings (51 advisories, 9 high), a profitable real-router route (the tested route is loss-making and intentionally reverts), and independent external security audit. Draft PR #1's Hardhat 3 migration has reduced high-severity advisories to zero (3 low remain on the last completed audit run); its Arbitrum fork compatibility must pass before merge. Deploy only with explicit authorization, and test emergency pause/recovery. Keep private keys in a local secret store or dedicated runtime environment; never commit or paste them into chat.

**No profit is guaranteed.** Arbitrage can lose funds through gas, slippage, MEV, liquidity changes, RPC delay, token behavior, contract bugs and failed transactions.

## Configured market: WETH/USDC

`config/pairs.json` is configured for Arbitrum One WETH (`0x82aF49447D8a07e3bd95BD0d56f35241523fBab1`, 18 decimals) against Circle-native USDC (`0xaf88d065e77c8cC2239327C5EDb3A432268e5831`, 6 decimals). This deliberately uses native USDC, not bridged USDC.e (`0xff970a61...`). The scanner quote size is 0.01 WETH, with V3 fee tiers 500, 3000 and 10000. This is a quote-only input, not an order size or authorization to trade.
