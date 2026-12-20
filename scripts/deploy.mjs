import "dotenv/config";
import { network } from "hardhat";

async function main() {
  if (process.env.DEPLOY_CONFIRM !== "I_UNDERSTAND_MAINNET_DEPLOYMENT") {
    throw new Error("Set DEPLOY_CONFIRM=I_UNDERSTAND_MAINNET_DEPLOYMENT to authorize a real Arbitrum deployment.");
  }
  const { ethers } = await network.create();
  const chain = await ethers.provider.getNetwork();
  if (chain.chainId !== 42161n) throw new Error(`Wrong chain ID: ${chain.chainId}`);
  const [deployer] = await ethers.getSigners();
  if (!deployer) throw new Error("No deployer configured. Set PRIVATE_KEY locally in .env.");
  const Factory = await ethers.getContractFactory("AutoArb");
  const contract = await Factory.deploy(deployer.address);
  await contract.waitForDeployment();
  console.log(JSON.stringify({
    chainId: chain.chainId.toString(),
    deployer: deployer.address,
    contract: await contract.getAddress(),
    txHash: contract.deploymentTransaction().hash
  }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
