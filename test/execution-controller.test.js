"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {ethers}=require("ethers");
const {buildTradeTransaction,submitTrade}=require("../src/execution-controller");

test("builds an Arbitrum executor transaction without broadcasting",()=>{
  const trade={
    tokenIn:"0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",
    tokenOut:"0xaf88d065e77c8cC2239327C5EDb3A432268e5831",
    routerBuy:"0x1111111111111111111111111111111111111111",
    routerSell:"0x2222222222222222222222222222222222222222",
    buyFee:3000,sellFee:500,buyOnAlgebra:false,sellOnAlgebra:false,
    amount:10000000000000000n,minProfit:1000n,deadline:2000000000n,
    minBuyAmountOut:1n,minSellAmountOut:1001n
  };
  const tx=buildTradeTransaction({contractAddress:"0x3333333333333333333333333333333333333333",trade});
  assert.equal(tx.chainId,42161);
  assert.equal(tx.value,"0x0");
  assert.equal(tx.to,"0x3333333333333333333333333333333333333333");
  assert.ok(tx.data.startsWith("0x"));
});

test("rejects identical routers before building calldata",()=>{
  const trade={tokenIn:"0x82aF49447D8a07e3bd95BD0d56f35241523fBab1",tokenOut:"0xaf88d065e77c8cC2239327C5EDb3A432268e5831",routerBuy:"0x1111111111111111111111111111111111111111",routerSell:"0x1111111111111111111111111111111111111111",buyFee:3000,sellFee:500,buyOnAlgebra:false,sellOnAlgebra:false,amount:1n,minProfit:1n,deadline:2000000000n,minBuyAmountOut:1n,minSellAmountOut:2n};
  assert.throws(()=>buildTradeTransaction({contractAddress:"0x3333333333333333333333333333333333333333",trade}),/distinct router/);
});

test("broadcast path remains disabled unless explicit gates are set",async()=>{
  const oldLive=process.env.LIVE_TRADING_ENABLED;
  const oldApproval=process.env.AUTOARB_BROADCAST_APPROVED;
  delete process.env.LIVE_TRADING_ENABLED; delete process.env.AUTOARB_BROADCAST_APPROVED;
  await assert.rejects(submitTrade(),/Live trading is disabled/);
  if(oldLive===undefined) delete process.env.LIVE_TRADING_ENABLED; else process.env.LIVE_TRADING_ENABLED=oldLive;
  if(oldApproval===undefined) delete process.env.AUTOARB_BROADCAST_APPROVED; else process.env.AUTOARB_BROADCAST_APPROVED=oldApproval;
});
