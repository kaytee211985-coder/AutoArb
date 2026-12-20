import "dotenv/config";
import { defineConfig } from "hardhat/config";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

const rpcUrl = process.env.ARB_RPC_URL ?? "https://arb-mainnet.g.alchemy.com/public";

// Deterministic fork pin. Fork tests run against the same Arbitrum state
// every time -- same block, pools, quotes and Balancer state -- so changing
// on-chain state cannot turn CI red when no code changed. Test deadlines
// are derived from the fork block timestamp, so a pinned block does not
// expire them.
//
// Block 535041811 is Arbitrum One on 2026-12-20. The public RPC above was
// checked that day and served archive state back to at least 2026-09-14,
// so this pin does not depend on recent-state retention. Bump it
// deliberately when you want fresher state, and let CI prove the new block
// before merging.
//
// Overrides: ARB_FORK_BLOCK=<number> forks that block;
// ARB_FORK_BLOCK=latest forks live state (useful to check for drift, not
// for CI).
const DEFAULT_FORK_BLOCK = 535041811;
const forkBlockRaw = process.env.ARB_FORK_BLOCK;
const forkBlock =
  forkBlockRaw === undefined || forkBlockRaw === ""
    ? DEFAULT_FORK_BLOCK
    : forkBlockRaw === "latest"
      ? undefined
      : Number(forkBlockRaw);
if (forkBlock !== undefined && (!Number.isSafeInteger(forkBlock) || forkBlock <= 0)) {
  throw new Error(
    `ARB_FORK_BLOCK must be a positive integer or "latest", got: ${forkBlockRaw}`
  );
}

export default defineConfig({
  chainDescriptors: {
    42161: {
      name: "Arbitrum One",
      chainType: "generic",
      hardforkHistory: {
        prague: { blockNumber: 0 }
      },
      blockExplorers: {
        etherscan: {
          name: "Arbiscan",
          url: "https://arbiscan.io",
          apiUrl: "https://api.etherscan.io/v2/api"
        }
      }
    }
  },
  plugins: [hardhatToolboxMochaEthers],
  solidity: {
    version: "0.8.24",
    settings: { optimizer: { enabled: true, runs: 300 } }
  },
  networks: {
    arbitrumFork: {
      type: "edr-simulated",
      chainType: "generic",
      chainId: 42161,
      forking: {
        url: rpcUrl,
        ...(forkBlock === undefined ? {} : { blockNumber: forkBlock })
      }
    },
    arbitrumOne: {
      type: "http",
      chainType: "generic",
      chainId: 42161,
      url: rpcUrl,
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : []
    }
  }
});
