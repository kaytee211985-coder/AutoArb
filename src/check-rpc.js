require("dotenv").config();
const { ethers } = require("ethers");

async function main() {
  const url = process.env.ARB_RPC_URL;
  if (!url) throw new Error("ARB_RPC_URL is missing. Add it to your local .env file.");
  const provider = new ethers.JsonRpcProvider(url, undefined, { staticNetwork: false });
  const network = await provider.getNetwork();
  if (network.chainId !== 42161n) {
    throw new Error(`Wrong network. Expected Arbitrum One chain ID 42161, got ${network.chainId}.`);
  }
  const [blockNumber, feeData] = await Promise.all([
    provider.getBlockNumber(),
    provider.getFeeData()
  ]);
  console.log(JSON.stringify({
    status: "CONNECTED",
    network: "Arbitrum One",
    chainId: network.chainId.toString(),
    latestBlock: blockNumber,
    gasPriceWei: feeData.gasPrice?.toString() ?? null,
    endpointType: url.includes("/public") ? "Alchemy shared public endpoint" : "Configured RPC endpoint"
  }, null, 2));
}
main().catch((error) => {
  console.error("RPC check failed:", error.shortMessage || error.message);
  process.exitCode = 1;
});
