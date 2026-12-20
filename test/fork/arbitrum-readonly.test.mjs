import { expect } from "chai";
import { network } from "hardhat";
const { ethers } = await network.create();
const { Interface } = require("ethers");

describe("Arbitrum One fork: read-only venue checks", function () {
  it("forks chain 42161 and confirms Balancer Vault fee view", async function () {
    const network = await ethers.provider.getNetwork();
    expect(network.chainId).to.equal(42161n);
    const vault = new ethers.Contract("0xBA12222222228d8Ba445958a75a0704d566BF2C8", ["function getProtocolFeesCollector() view returns (address)"], ethers.provider);
    const collectorAddress = await vault.getProtocolFeesCollector();
    expect(collectorAddress).not.to.equal(ethers.ZeroAddress);
    const collector = new ethers.Contract(collectorAddress, ["function getFlashLoanFeePercentage() view returns (uint256)"], ethers.provider);
    const fee = await collector.getFlashLoanFeePercentage();
    expect(fee).to.be.gte(0n);
    expect(fee).to.be.lte(10n ** 18n);
  });

  it("confirms Uniswap V3 factory pool and QuoterV2 call for WETH/USDC", async function () {
    const factoryAddress = "0x1F98431c8aD98523631AE4a59f267346ea31F984";
    const quoterAddress = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e";
    const routerAddress = "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45";
    const weth = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
    const usdc = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
    const factory = new ethers.Contract(factoryAddress, ["function getPool(address,address,uint24) view returns (address)"], ethers.provider);
    const quoter = new ethers.Contract(quoterAddress, ["function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)"], ethers.provider);
    expect(await ethers.provider.getCode(routerAddress)).not.to.equal("0x");
    expect(await ethers.provider.getCode(quoterAddress)).not.to.equal("0x");
    const amountIn = ethers.parseEther("0.01");
    let successful = false;
    for (const fee of [500, 3000, 10000]) {
      const pool = await factory.getPool(weth, usdc, fee);
      if (pool === ethers.ZeroAddress) continue;
      const result = await quoter.quoteExactInputSingle.staticCall({tokenIn:weth,tokenOut:usdc,amountIn,fee,sqrtPriceLimitX96:0});
      expect(result.amountOut).to.be.gt(0n);
      successful = true;
    }
    expect(successful, "at least one WETH/USDC fee tier must exist and quote").to.equal(true);
  });
});
