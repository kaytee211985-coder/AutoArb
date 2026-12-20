const { expect } = require("chai");
const { ethers } = require("hardhat");

const WETH = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
const VAULT = "0xBA12222222228d8Ba445958a75a0704d566BF2C8";

async function deployFixture(bonus, tokenName = "MockMintableToken", tokenArgs = [], ownerIsBuyRouter = false) {
  const [owner] = await ethers.getSigners();
  await ethers.provider.send("hardhat_setBalance", [owner.address, ethers.toBeHex(ethers.parseEther("100"))]);
  const Token = await ethers.getContractFactory(tokenName);
  const intermediate = await Token.deploy(...tokenArgs);
  const Router = await ethers.getContractFactory("MockSwapRouter");
  const buy = await Router.deploy(true, 0);
  const sell = await Router.deploy(false, bonus);
  const Executor = await ethers.getContractFactory("AutoArb");
  const executor = await Executor.deploy(ownerIsBuyRouter ? await buy.getAddress() : owner.address);
  const weth = new ethers.Contract(WETH, [
    "function deposit() payable",
    "function transfer(address,uint256) returns (bool)",
    "function balanceOf(address) view returns (uint256)"
  ], owner);
  await weth.deposit({ value: ethers.parseEther("0.02") });
  await weth.transfer(await sell.getAddress(), ethers.parseEther("0.02"));
  if (ownerIsBuyRouter) {
    await buy.callTarget(await executor.getAddress(), executor.interface.encodeFunctionData("setRouterApproval", [await buy.getAddress(), true]));
    await buy.callTarget(await executor.getAddress(), executor.interface.encodeFunctionData("setRouterApproval", [await sell.getAddress(), true]));
    await buy.callTarget(await executor.getAddress(), executor.interface.encodeFunctionData("setMaxLoanAmount", [WETH, ethers.parseEther("0.01")]));
  } else {
    await executor.setRouterApproval(await buy.getAddress(), true);
    await executor.setRouterApproval(await sell.getAddress(), true);
    await executor.setMaxLoanAmount(WETH, ethers.parseEther("0.01"));
  }
  return { owner, executor, intermediate, buy, sell, weth };
}

describe("Arbitrum fork: Balancer flash-loan execution simulation", function () {
  this.timeout(180000);

  before(async function () {
    const net = await ethers.provider.getNetwork();
    expect(net.chainId).to.equal(42161n);
    const vault = new ethers.Contract(VAULT, ["function getFlashLoanFeePercentage() view returns (uint256)"], ethers.provider);
    expect(await vault.getFlashLoanFeePercentage()).to.be.gte(0n);
  });

  it("deploys executor and completes a simulated two-router Balancer round trip", async function () {
    const { owner, executor, intermediate, buy, sell, weth } = await deployFixture(ethers.parseEther("0.001"));
    const ownerBalanceBefore = await weth.balanceOf(owner.address);
    const block = await ethers.provider.getBlock("latest");
    const amount = ethers.parseEther("0.01");
    await expect(executor.executeTrade({
      tokenIn: WETH,
      tokenOut: await intermediate.getAddress(),
      routerBuy: await buy.getAddress(),
      routerSell: await sell.getAddress(),
      buyFee: 3000,
      sellFee: 500,
      buyOnAlgebra: false,
      sellOnAlgebra: false,
      amount,
      minProfit: ethers.parseEther("0.0005"),
      deadline: BigInt(block.timestamp + 120),
      minBuyAmountOut: amount * 1000n,
      minSellAmountOut: amount + ethers.parseEther("0.0005"),
      balanceBefore: 0n
    })).to.emit(executor, "ArbitrageExecuted");
    expect(await weth.balanceOf(owner.address)).to.be.gt(ownerBalanceBefore);
  });

  it("rejects a non-Balancer callback caller", async function () {
    const { executor } = await deployFixture(ethers.parseEther("0.001"));
    await expect(executor.receiveFlashLoan([], [], [], "0x")).to.be.revertedWith("NOT_BALANCER");
  });

  it("reverts atomically when the second leg cannot meet its minimum output", async function () {
    const { executor, intermediate, buy, sell } = await deployFixture(0n);
    const block = await ethers.provider.getBlock("latest");
    const amount = ethers.parseEther("0.01");
    await expect(executor.executeTrade({
      tokenIn: WETH,
      tokenOut: await intermediate.getAddress(),
      routerBuy: await buy.getAddress(),
      routerSell: await sell.getAddress(),
      buyFee: 3000,
      sellFee: 500,
      buyOnAlgebra: false,
      sellOnAlgebra: false,
      amount,
      minProfit: ethers.parseEther("0.0005"),
      deadline: BigInt(block.timestamp + 120),
      minBuyAmountOut: amount * 1000n,
      minSellAmountOut: amount + ethers.parseEther("0.0005"),
      balanceBefore: 0n
    })).to.be.revertedWith("MOCK_MIN_OUT");
  });
});
