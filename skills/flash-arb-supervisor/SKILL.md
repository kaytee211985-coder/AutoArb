---
name: flash-arb-supervisor
description: Read-only AutoArb supervisor. Summarizes the last 24 hours of simulated spreads, gas cost, win rate, RPC latency and DEX router integrity; recommends tuning without changing live settings or keys.
---

# flash-arb-supervisor

## Purpose

Inspect AutoArb simulation results, RPC health telemetry and the configured Arbitrum DEX router registry. Produce a concise operational report and parameter recommendations. This skill is strictly read-only except for the explicit one-time router-baseline initialization command described below.

## Installation and invocation

For a project-local Hermes install, open a Hermes session from this repository and run `hermes skills trust` once to trust the project skills. Hermes then discovers this skill from `.hermes/skills/flash-arb-supervisor/`; invoke it as `/flash-arb-supervisor` or ask Hermes to use `flash-arb-supervisor`.

For a profile-level reusable install, use `hermes skills install kaytee211985-coder/AutoArb/skills/flash-arb-supervisor`.

Run the report helper from the AutoArb repository root:

```bash
node .hermes/skills/flash-arb-supervisor/scripts/report.mjs  # project-local skill
# For profile-installed copy: node "$HOME/.hermes/skills/flash-arb-supervisor/scripts/report.mjs"
```

Optional environment overrides:
- `AUTOARB_ROOT`: repository root (defaults to current working directory).
- `SIM_RESULTS_FILE`: defaults to `logs/sim_results.json`.
- `RPC_HEALTH_FILE`: defaults to `logs/rpc-health.json`.
- `DEX_REGISTRY_FILE`: defaults to `config/dexes.arbitrum.json`.
- `ROUTER_BASELINE_FILE`: defaults to `config/router-baseline.json`.
- `ARB_RPC_URL` (or `RPC_URL`): read-only Arbitrum One RPC used to check router runtime bytecode. Never request or read a private key.

## Expected telemetry formats

Simulation results may be a JSON array or an object containing `results`, `records`, `simulations`, or `opportunities`. Each record should include:
- `timestamp`: ISO-8601 or Unix timestamp (seconds or milliseconds).
- `pair` or `symbol`.
- `buyVenue` and `sellVenue` (or `route`).
- Spread: preferably `netProfitBps`, `netSpreadBps`, `spreadBps`, or `grossProfitBps`.
- Gas: `gasCostUsd`, `gasCostEth`, or `gasCostWethWei`.
- Simulation outcome: `status` / `result` / `simulationStatus` with success/failure values, or boolean `success` / `reverted`.

RPC health file may be an array or object containing `results` or `records`; each record must include timestamp and `latencyMs` (or `latency_ms`). Samples older than 24 hours are excluded. A latency strictly greater than 250ms is an alert.

## Required report

1. Top five detected spreads from the last rolling 24 hours, ranked descending. Include timestamp, token pair, venue route, spread in basis points, profit field if present, and recorded simulation status. Never call a quote a realized profit.
2. Average gas cost. Preserve units; if mixed units occur, state that a single average cannot safely be calculated.
3. Simulation win rate = successful classified simulations / all classified simulation outcomes. Show the sample count. If no outcome is recorded, report unavailable, not zero.
4. RPC health: sample count, average and maximum latency, count above 250ms. Flag missing or stale telemetry rather than assuming healthy RPC.
5. Router integrity: compare configured router addresses to the pinned baseline and, when RPC is configured, compare runtime bytecode hashes. Flag changed addresses, missing code, changed bytecode, missing baseline, or inability to check. A bytecode change is a signal requiring investigation, not proof of a malicious upgrade; proxy implementation slots are not currently resolved by this generic code-hash check.
6. Recommendations for minimum net-profit threshold, candidate token pairs and loan-size bands. Recommendations must cite observed sample size, gas burden, latency and liquidity/slippage evidence. If the dataset lacks depth/impact or failed-simulation evidence, explicitly say loan sizing cannot be safely inferred and recommend smaller fork-only test sizes rather than a live size.

## Router baseline

The skill does not silently trust the current registry as its own baseline. An operator must intentionally capture the known-good Arbitrum router addresses and bytecode hashes once:

```bash
ARB_RPC_URL="$ARB_RPC_URL" node skills/flash-arb-supervisor/scripts/report.mjs --init-router-baseline
```

This creates `config/router-baseline.json` with exclusive-create semantics and refuses to overwrite an existing baseline. Keep this file under version control after independently verifying the addresses and code hashes. Do not reinitialize after an unexpected change; investigate and review first.

## Safety rules

- Read-only: never sign, submit, deploy, pause, unpause, or execute a transaction.
- Never modify `PRIVATE_KEY`, wallet keys, contract addresses, deployment settings, thresholds, loan sizes, router registry, or live contract state.
- Never request, print, store, or transmit secrets. Only read an RPC URL from the environment for public read-only JSON-RPC calls.
- Parameter tuning is advisory. Present proposed values and rationale; require an explicit human change and separate review.
- If simulation data, timestamps, gas units, outcome labels, RPC samples or router baseline are missing, report the limitation. Do not invent metrics.
- Distinguish quoted spread, simulated outcome, and realized on-chain profit.
- Treat router address or bytecode changes as a stop-and-review alert; do not update the baseline automatically.
