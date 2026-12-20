require("dotenv").config();
const { ethers } = require("ethers");

const ABI = [
  "function owner() view returns (address)",
  "function paused() view returns (bool)",
  "function approvedRouter(address) view returns (bool)",
  "function maxLoanAmount(address) view returns (uint256)"
];

async function main() {
  const rpc = process.env.ARB_RPC_URL;
  const key = process.env.PRIVATE_KEY;
  const address = process.env.ARBITRAGE_CONTRACT_ADDRESS;
  if (!rpc || !key || !address) throw new Error("ARB_RPC_URL, PRIVATE_KEY and ARBITRAGE_CONTRACT_ADDRESS are required.");
  const provider = new ethers.JsonRpcProvider(rpc);
  const wallet = new ethers.Wallet(key, provider);
  const network = await provider.getNetwork();
  if (network.chainId !== 42161n) throw new Error(`Expected Arbitrum One (42161), got ${network.chainId}`);
  const code = await provider.getCode(address);
  if (code === "0x") throw new Error("No contract bytecode at ARBITRAGE_CONTRACT_ADDRESS.");
  const contract = new ethers.Contract(address, ABI, provider);
  const owner = await contract.owner();
  const paused = await contract.paused();
  const signerIsOwner = owner.toLowerCase() === wallet.address.toLowerCase();
  console.log(JSON.stringify({
    chainId: network.chainId.toString(),
    wallet: wallet.address,
    contract: address,
    owner,
    signerIsOwner,
    paused,
    liveTradingEnabled: process.env.LIVE_TRADING_ENABLED === "true",
    status: signerIsOwner && !paused ? "OWNER_AND_CONTRACT_CHECKS_PASSED" : "NOT_READY"
  }, null, 2));
  if (!signerIsOwner) throw new Error("Configured wallet is not the contract owner.");
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
