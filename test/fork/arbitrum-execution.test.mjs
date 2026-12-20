import { expect } from "chai";
import { network } from "hardhat";
const { ethers } = await network.create();

const WETH = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";
const VAULT = "0xBA12222222228d8Ba445958a75a0704d566BF2C8";
const USDC = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831";
const UNISWAP_ROUTER = "0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45";
const UNISWAP_QUOTER = "0x61fFE014bA17989E743c5F6cB21bF9697530B21e";
const CAMELOT_ROUTER = "0x1F721E2E82F6676FCE4eA07A5958cF098D339e18";
const CAMELOT_QUOTER = "0x0Fc73040b26E9bC8514fA028D998E73A254Fa76E";

async function deployFixture(bonus, tokenName = "MockMintableToken", tokenArgs = [], ownerIsBuyRouter = false) {
  const [owner, other] = await ethers.getSigners();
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
  return { owner, other, executor, intermediate, buy, sell, weth };
}


async function deployCallbackFixture(mode) {
  const [owner] = await ethers.getSigners();
  const Vault = await ethers.getContractFactory("MockBalancerVault");
  const vault = await Vault.deploy();
  const Token = await ethers.getContractFactory("MockMintableToken");
  const intermediate = await Token.deploy();
  const Router = await ethers.getContractFactory("MockSwapRouter");
  const buy = await Router.deploy(true, 0);
  const sell = await Router.deploy(false, ethers.parseEther("0.001"));
  const Harness = await ethers.getContractFactory("AutoArbCallbackHarness");
  const executor = await Harness.deploy(owner.address, await vault.getAddress());
  await executor.setRouterApproval(await buy.getAddress(), true);
  await executor.setRouterApproval(await sell.getAddress(), true);
  await executor.setMaxLoanAmount(WETH, ethers.parseEther("0.01"));
  await vault.configure(mode, await intermediate.getAddress());
  return { owner, executor, intermediate, buy, sell, vault };
}

async function tradeFor(fixture, overrides = {}) {
  const block = await ethers.provider.getBlock("latest");
  const amount = ethers.parseEther("0.01");
  return {
    tokenIn: WETH,
    tokenOut: await fixture.intermediate.getAddress(),
    routerBuy: await fixture.buy.getAddress(),
    routerSell: await fixture.sell.getAddress(),
    buyFee: 3000,
    sellFee: 500,
    buyOnAlgebra: false,
    sellOnAlgebra: false,
    amount,
    minProfit: ethers.parseEther("0.0005"),
    deadline: BigInt(block.timestamp + 120),
    minBuyAmountOut: amount * 1000n,
    minSellAmountOut: amount + ethers.parseEther("0.0005"),
    balanceBefore: 0n,
    ...overrides
  };
}

describe("Arbitrum fork: Balancer flash-loan execution simulation", function () {
  this.timeout(180000);

  before(async function () {
    const net = await ethers.provider.getNetwork();
    expect(net.chainId).to.equal(42161n);
    const vault = new ethers.Contract(VAULT, ["function getProtocolFeesCollector() view returns (address)"], ethers.provider);
    const collectorAddress = await vault.getProtocolFeesCollector();
    expect(collectorAddress).not.to.equal(ethers.ZeroAddress);
    const collector = new ethers.Contract(collectorAddress, ["function getFlashLoanFeePercentage() view returns (uint256)"], ethers.provider);
    expect(await collector.getFlashLoanFeePercentage()).to.be.gte(0n);
  });


  it("executes both real Uniswap and Camelot router legs on the fork before expected profit guard reverts", async function () {
    const [owner] = await ethers.getSigners();
    const Executor = await ethers.getContractFactory("AutoArb");
    const executor = await Executor.deploy(owner.address);
    await executor.setRouterApproval(UNISWAP_ROUTER, true);
    await executor.setRouterApproval(CAMELOT_ROUTER, true);
    const amount = ethers.parseEther("0.01");
    await executor.setMaxLoanAmount(WETH, amount);

    const uniswapQuoter = new ethers.Contract(UNISWAP_QUOTER, [
      "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)"
    ], ethers.provider);
    const [usdcOut] = await uniswapQuoter.quoteExactInputSingle.staticCall({
      tokenIn: WETH, tokenOut: USDC, amountIn: amount, fee: 500, sqrtPriceLimitX96: 0
    });

    const camelotQuoter = new ethers.Contract(CAMELOT_QUOTER, [
      "function quoteExactInputSingle(address tokenIn,address tokenOut,uint256 amountIn,uint160 limitSqrtPrice) returns (uint256 amountOut,uint16 fee)"
    ], ethers.provider);
    const [wethOut] = await camelotQuoter.quoteExactInputSingle.staticCall(USDC, WETH, usdcOut, 0);

    const block = await ethers.provider.getBlock("latest");
    const trade = {
      tokenIn: WETH,
      tokenOut: USDC,
      routerBuy: UNISWAP_ROUTER,
      routerSell: CAMELOT_ROUTER,
      buyFee: 500,
      sellFee: 100,
      buyOnAlgebra: false,
      sellOnAlgebra: true,
      amount,
      minProfit: ethers.parseEther("0.0005"),
      deadline: BigInt(block.timestamp + 120),
      minBuyAmountOut: usdcOut * 9990n / 10000n,
      minSellAmountOut: wethOut * 9990n / 10000n,
      balanceBefore: 0n
    };

    // Both real routers should accept the executor's calldata and complete their swaps.
    // The transaction is intentionally reverted at the final profit guard because the
    // quoted round trip is not expected to earn the configured 0.0005 WETH minimum.
    await expect(executor.executeTrade(trade)).to.be.revertedWith("MIN_PROFIT_NOT_MET");
  });

  it("deploys executor and completes a simulated two-router Balancer round trip", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    const before = await fixture.weth.balanceOf(fixture.owner.address);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.emit(fixture.executor, "ArbitrageExecuted");
    expect(await fixture.weth.balanceOf(fixture.owner.address)).to.be.gt(before);
  });


  it("rejects malformed callback token arrays", async function () {
    const fixture = await deployCallbackFixture(1);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("BAD_CALLBACK");
  });

  it("rejects malformed callback fee arrays", async function () {
    const fixture = await deployCallbackFixture(4);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("BAD_CALLBACK");
  });

  it("rejects a callback with the wrong loan token", async function () {
    const fixture = await deployCallbackFixture(2);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("LOAN_MISMATCH");
  });

  it("rejects a callback with the wrong loan amount", async function () {
    const fixture = await deployCallbackFixture(3);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("LOAN_MISMATCH");
  });

  it("rejects a non-owner trade caller", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await expect(fixture.executor.connect(fixture.other).executeTrade(await tradeFor(fixture))).to.be.revertedWith("NOT_OWNER");
  });

  it("rejects a non-Balancer callback caller", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await expect(fixture.executor.receiveFlashLoan([], [], [], "0x")).to.be.revertedWith("NOT_BALANCER");
  });

  it("rejects a callback from the Vault when no flash loan is active", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await ethers.provider.send("hardhat_impersonateAccount", [VAULT]);
    await ethers.provider.send("hardhat_setBalance", [VAULT, ethers.toBeHex(ethers.parseEther("1"))]);
    try {
      const vaultSigner = await ethers.getSigner(VAULT);
      await expect(fixture.executor.connect(vaultSigner).receiveFlashLoan([WETH], [1n], [0n], "0x")).to.be.revertedWith("BAD_CALLBACK");
    } finally {
      await ethers.provider.send("hardhat_stopImpersonatingAccount", [VAULT]);
    }
  });

  it("blocks nested executeTrade reentrancy from an approved router", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"), "MockMintableToken", [], true);
    const trade = await tradeFor(fixture);
    await fixture.buy.configureReentry(await fixture.executor.getAddress(), fixture.executor.interface.encodeFunctionData("executeTrade", [trade]));
    await expect(fixture.buy.callTarget(await fixture.executor.getAddress(), fixture.executor.interface.encodeFunctionData("executeTrade", [trade]))).to.emit(fixture.executor, "ArbitrageExecuted");
    expect(await fixture.buy.lastReentryAttempted()).to.equal(true);
    expect(await fixture.buy.lastReentrySucceeded()).to.equal(false);
  });

  it("blocks owner-only administrative changes during an active trade", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"), "MockMintableToken", [], true);
    await fixture.buy.configureReentry(await fixture.executor.getAddress(), fixture.executor.interface.encodeFunctionData("setPaused", [true]));
    await fixture.buy.callTarget(await fixture.executor.getAddress(), fixture.executor.interface.encodeFunctionData("executeTrade", [await tradeFor(fixture)]));
    expect(await fixture.buy.lastReentryAttempted()).to.equal(true);
    expect(await fixture.buy.lastReentrySucceeded()).to.equal(false);
    expect(await fixture.executor.paused()).to.equal(false);
  });

  it("supports an ERC-20 that returns no data from approve and transfer", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"), "MockNoReturnToken");
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.emit(fixture.executor, "ArbitrageExecuted");
  });

  it("fails closed when an intermediate token charges transfer fees", async function () {
    const fixture = await deployFixture(0n, "MockFeeOnTransferToken", [100]);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture, {
      minSellAmountOut: ethers.parseEther("0.0105")
    }))).to.be.revertedWith("MOCK_MIN_OUT");
  });

  it("enforces the measured first-leg minimum even if a router misreports success", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await expect(fixture.executor.executeTrade(await tradeFor(fixture, {
      minBuyAmountOut: ethers.parseEther("11")
    }))).to.be.revertedWith("BUY_MIN_OUT_NOT_MET");
  });

  it("reverts atomically when the second leg cannot meet its minimum output", async function () {
    const fixture = await deployFixture(0n);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("MOCK_MIN_OUT");
  });

  it("reverts when gross proceeds cannot cover the flash loan fee and minimum profit", async function () {
    const fixture = await deployFixture(0n);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture, {
      minSellAmountOut: ethers.parseEther("0.01")
    }))).to.be.revertedWith("MIN_PROFIT_NOT_MET");
  });


  it("rejects execution while paused", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await fixture.executor.setPaused(true);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("PAUSED");
  });

  it("rejects a router that is not allowlisted", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await fixture.executor.setRouterApproval(await fixture.buy.getAddress(), false);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("ROUTER_NOT_APPROVED");
  });

  it("rejects a flash-loan amount above the configured cap", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await fixture.executor.setMaxLoanAmount(WETH, ethers.parseEther("0.005"));
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("LOAN_LIMIT");
  });

  it("rejects a zero-output first swap", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await fixture.buy.setForceZeroOutput(true);
    await expect(fixture.executor.executeTrade(await tradeFor(fixture))).to.be.revertedWith("BUY_MIN_OUT_NOT_MET");
  });

  it("rejects an expired trade deadline", async function () {
    const fixture = await deployFixture(ethers.parseEther("0.001"));
    await expect(fixture.executor.executeTrade(await tradeFor(fixture, { deadline: 1n }))).to.be.revertedWith("BAD_DEADLINE");
  });
});
