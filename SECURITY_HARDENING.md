# AutoArb deployment and execution safety checklist

## Current release status

- Live transaction broadcasting remains **not implemented** by `src/execution-controller.js`.
- `LIVE_TRADING_ENABLED` must remain `false`.
- The current contract is `contracts/AutoArb.sol` and uses the Balancer V2 Vault, not Aave.
- There is no `./bot` directory or `FlashArbExecutor.sol` in the repository at this revision.

## Arbitrum transaction routing / MEV notes

Arbitrum One does not use Ethereum's public gossip mempool. Its documented direct sequencer endpoint is `https://arb1-sequencer.arbitrum.io/rpc`; it accepts raw-transaction submission methods rather than acting as a general read RPC. Use a separate trusted read/simulation RPC and submit signed raw transactions only to the configured sequencer endpoint. Do not silently fall back to a public transaction-submission endpoint.

This is direct sequencer routing, **not a guarantee of ordering, inclusion, censorship resistance, or immunity from sequencer-level ordering**. Flashbots Protect's documented endpoint currently supports Ethereum mainnet (chain ID 1), not Arbitrum One. Do not point an Arbitrum transaction at Flashbots Protect. bloXroute's currently documented transaction relay chain list does not establish Arbitrum One support; verify current provider support and contract terms before enabling any third-party relay.

Recommended configuration:
- `ARB_RPC_URL`: trusted Arbitrum read/fork RPC.
- `PRIVATE_TX_RPC_URL=https://arb1-sequencer.arbitrum.io/rpc`: direct Arbitrum sequencer submission endpoint.
- `PRIVATE_TX_MODE=arbitrum-sequencer`: explicit transport selection.
- `PRIVATE_TX_REQUIRED=true`: fail closed if the private/direct submission endpoint is missing or unavailable; never fall back to public broadcast.

The current release intentionally has no broadcast implementation. These settings are a deployment design, not permission to submit transactions.

## Circuit breaker

- `MIN_BURNER_ETH_BALANCE`: minimum burner wallet ETH reserve; default `0.005`.
- Open the breaker after three consecutive mined transaction receipts with status 0.
- Reset the consecutive-revert counter only after a successful mined receipt.
- A low burner balance permanently opens the breaker for that process; restart only after operator investigation and explicit reset.
- The scanner currently operates read-only. Receipt monitoring must be connected to any future broadcaster before that broadcaster can be considered production-ready.

## Required secrets and configuration

Never put secret values in this file, source code, GitHub issues, chat, or memory. Store secrets only in a local untracked `.env` file or a managed secret store.

| Requested name | Current repository name / guidance |
|---|---|
| `RPC_URL` | Existing code expects `ARB_RPC_URL` (Arbitrum One read RPC). |
| `PRIVATE_KEY` | Dedicated burner key only; do not use a wallet holding unrelated funds. |
| `AAVE_POOL_PROVIDER` | **Not applicable.** This contract borrows from the Balancer V2 Vault at its constant address; it does not use Aave. |
| `CONTRACT_ADDRESS` | Existing preflight expects `ARBITRAGE_CONTRACT_ADDRESS`. Must be the reviewed `AutoArb` deployment. |

Additional configuration:
- `LIVE_TRADING_ENABLED=false`
- `PRIVATE_TX_RPC_URL=https://arb1-sequencer.arbitrum.io/rpc`
- `PRIVATE_TX_MODE=arbitrum-sequencer`
- `PRIVATE_TX_REQUIRED=true`
- `MIN_BURNER_ETH_BALANCE=0.005`
- `DEPLOY_CONFIRM` only for an explicitly approved deployment.

## Before any deployment

- [ ] Confirm Arbitrum One chain ID 42161 and trusted RPC.
- [ ] Confirm the exact source commit, compiler version, optimizer settings and bytecode.
- [ ] Confirm Balancer Vault address and flash-loan fee behavior; do not configure Aave variables.
- [ ] Verify router bytecode, adapter version, token allowlist and both swap minimum outputs.
- [ ] Use a multisig or hardware-backed owner; a burner EOA should not own the executor.
- [ ] Set conservative loan caps, deadlines, gas caps and minimum profit.
- [ ] Run unit tests, Solidity compilation, Arbitrum fork tests and fuzz tests.
- [ ] Run dependency audit and secret scan.
- [ ] Obtain an independent smart-contract security audit of the exact release commit.
- [ ] Keep live broadcasting disabled until separately reviewed and explicitly authorized.

## Secret hygiene verification

Repository review found only an empty `PRIVATE_KEY=` placeholder in `.env.example`; `.gitignore` excludes `.env` and `.env.*` while re-including `.env.example`. This is not proof that no secret was ever committed in history or stored in external memory systems. Run a history-aware secret scanner (for example, Gitleaks) over all branches and commit history, rotate any exposed key, and inspect ChatGPT Memory settings yourself. Do not store keys, seed phrases, RPC credentials or signing secrets in assistant memory.
