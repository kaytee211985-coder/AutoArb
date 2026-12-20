import "dotenv/config";
import { defineConfig } from "hardhat/config";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

const rpcUrl = process.env.ARB_RPC_URL ?? "https://arb-mainnet.g.alchemy.com/public";

// Optional deterministic fork pin. CI sets ARB_FORK_BLOCK so fork tests run
// against the same Arbitrum state every time; locally, leaving it unset
// forks the latest block as before. Set it to check a specific block, or
// unset it to see whether live state has drifted from the CI pin.
const forkBlockRaw = process.env.ARB_FORK_BLOCK;
const forkBlock =
  forkBlockRaw === undefined || forkBlockRaw === "" ? undefined : Number(forkBlockRaw);
if (forkBlock !== undefined && (!Number.isSafeInteger(forkBlock) || forkBlock <= 0)) {
  throw new Error(`ARB_FORK_BLOCK must be a positive integer, got: ${forkBlockRaw}`);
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
