import "dotenv/config";
import { defineConfig } from "hardhat/config";
import hardhatToolboxMochaEthers from "@nomicfoundation/hardhat-toolbox-mocha-ethers";

const rpcUrl = process.env.ARB_RPC_URL ?? "https://arb-mainnet.g.alchemy.com/public";

export default defineConfig({
  chainDescriptors: {
    42161: {
      name: "Arbitrum One",
      chainType: "generic",
      hardforkHistory: {
        merge: { timestamp: 1622240000 },
        shanghai: { blockNumber: 184097479 },
        cancun: { blockNumber: 190301729 },
        prague: { blockNumber: 348448105 }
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
      forking: { url: rpcUrl }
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
