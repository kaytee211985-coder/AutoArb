# AutoArb

Live-targeted Arbitrum One cross-DEX arbitrage project. The repository currently contains a read-only on-chain quote scanner and a flash-loan executor contract draft. **It does not submit trades or deploy contracts automatically.**

## Venue registry

The registry is in `config/dexes.arbitrum.json`.

| Venue | Registry status | Integration |
|---|---|---|
| Uniswap V3 | Enabled | V3 QuoterV2 quote adapter; SwapRouter02 address |
| Camelot V3 | Enabled | Algebra-style quote adapter; Camelot V3 router |
| Ramses V3 | Enabled | V3 QuoterV2 quote adapter; Ramses V3 router |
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

The scanner compares a buy quote on one venue with a reverse sell quote on another venue for the same configured pair. It reports **gross quote candidates only**. It does not deduct gas, Balancer flash-loan fees, MEV costs, price impact beyond the quoter result, or execution failure risk. A positive quote is not a profitable trade signal.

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
- The executor's router interfaces must be verified against each selected deployment before any integration is enabled for execution.
- The `LIVE_TRADING_ENABLED` setting remains false by default.
- No contract deployment or trade transaction is performed by this setup.

Before live use: compile, unit test, fork test against Arbitrum state, validate each router ABI/address and token behavior, add net-profit/gas/flash-fee checks, perform independent security review, deploy only with explicit owner authorization, and test emergency pause/recovery. Keep private keys in a local secret store or dedicated runtime environment; never commit or paste them into chat.

**No profit is guaranteed.** Arbitrage can lose funds through gas, slippage, MEV, liquidity changes, RPC delay, token behavior, contract bugs and failed transactions.

## Configured market: WETH/USDC

`config/pairs.json` is configured for Arbitrum One WETH (`0x82aF49447D8a07e3bd95BD0d56f35241523fBab1`, 18 decimals) against Circle-native USDC (`0xaf88d065e77c8cC2239327C5EDb3A432268e5831`, 6 decimals). This deliberately uses native USDC, not bridged USDC.e (`0xff970a61...`). The scanner quote size is 0.01 WETH, with V3 fee tiers 500, 3000 and 10000. This is a quote-only input, not an order size or authorization to trade.
