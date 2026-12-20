require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config();
module.exports = {
  solidity: { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 300 } } },
  networks: {
    hardhat: process.env.ARB_FORK_TEST === "true" ? { chainId: 42161, forking: { url: process.env.ARB_RPC_URL || "https://arb-mainnet.g.alchemy.com/public" } } : {},
    arbitrumOne: {
      url: process.env.ARB_RPC_URL || "https://arb1.arbitrum.io/rpc",
      accounts: process.env.PRIVATE_KEY ? [process.env.PRIVATE_KEY] : []
    }
  }
};
