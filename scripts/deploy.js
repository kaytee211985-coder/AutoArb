const hre = require("hardhat");
require("dotenv").config();

async function main() {
  if (hre.network.name === "arbitrumOne" && process.env.DEPLOY_CONFIRM !== "I_UNDERSTAND_MAINNET_DEPLOYMENT") {
    throw new Error("Set DEPLOY_CONFIRM=I_UNDERSTAND_MAINNET_DEPLOYMENT to authorize a real Arbitrum deployment.");
  }
  const [deployer] = await hre.ethers.getSigners();
  if (!deployer) throw new Error("No deployer configured. Set PRIVATE_KEY locally in .env.");
  const network = await hre.ethers.provider.getNetwork();
  if (hre.network.name === "arbitrumOne" && network.chainId !== 42161n) {
    throw new Error(`Wrong chain ID: ${network.chainId}`);
  }
  const Factory = await hre.ethers.getContractFactory("AutoArb");
  const contract = await Factory.deploy(deployer.address);
  await contract.waitForDeployment();
  console.log(JSON.stringify({
    network: hre.network.name,
    chainId: network.chainId.toString(),
    deployer: deployer.address,
    contract: await contract.getAddress(),
    txHash: contract.deploymentTransaction().hash
  }, null, 2));
}
main().catch((error) => { console.error(error); process.exitCode = 1; });
