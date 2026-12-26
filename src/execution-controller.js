"use strict";
const { ethers } = require("ethers");
const { circuitBreaker } = require("./circuit-breaker");
const ABI = [
  "function executeTrade((address tokenIn,address tokenOut,address routerBuy,address routerSell,uint24 buyFee,uint24 sellFee,bool buyOnAlgebra,bool sellOnAlgebra,uint256 amount,uint256 minProfit,uint256 deadline,uint256 minBuyAmountOut,uint256 minSellAmountOut,uint256 balanceBefore) trade)"
];

function validateTrade(t) {
  for (const k of ["tokenIn","tokenOut","routerBuy","routerSell"]) {
    if (!ethers.isAddress(t[k])) throw new Error(`Invalid ${k}`);
  }
  if (t.tokenIn.toLowerCase()===t.tokenOut.toLowerCase()) throw new Error("Input and output tokens must differ");
  if (t.routerBuy.toLowerCase()===t.routerSell.toLowerCase()) throw new Error("Executor requires two distinct router addresses");
  for (const k of ["amount","minProfit","deadline","minBuyAmountOut","minSellAmountOut"]) {
    if (typeof t[k]!=="bigint" || t[k]<=0n) throw new Error(`${k} must be a positive bigint`);
  }
  if (!Number.isInteger(t.buyFee)||!Number.isInteger(t.sellFee)||t.buyFee<0||t.sellFee<0) throw new Error("Fee tiers must be non-negative integers");
}

function buildTradeTransaction({contractAddress,trade}) {
  if (!ethers.isAddress(contractAddress)) throw new Error("A deployed executor contract address is required");
  validateTrade(trade);
  const iface=new ethers.Interface(ABI);
  const normalized={...trade,balanceBefore:trade.balanceBefore??0n};
  const data=iface.encodeFunctionData("executeTrade",[normalized]);
  return {to:contractAddress,data,value:"0x0",chainId:42161};
}

async function simulateTrade({provider,from,transaction}) {
  if (!provider || !ethers.isAddress(from)) throw new Error("Provider and valid owner address are required");
  const [callResult,gasEstimate]=await Promise.all([
    provider.call({to:transaction.to,data:transaction.data,from}),
    provider.estimateGas({to:transaction.to,data:transaction.data,from})
  ]);
  return {callResult,gasEstimate:gasEstimate.toString(),broadcast:false};
}

function recordTransactionReceipt(receipt) {
  return circuitBreaker.recordReceipt(receipt);
}

async function checkBurnerGasBalance(provider, walletAddress) {
  if (!provider || !ethers.isAddress(walletAddress)) throw new Error("Provider and valid burner wallet address are required");
  const balance = await provider.getBalance(walletAddress);
  circuitBreaker.checkBalance(balance);
  return { balanceWei: balance, thresholdWei: circuitBreaker.minBalanceWei, halted: circuitBreaker.halted, reason: circuitBreaker.reason };
}

async function submitTrade() {
  circuitBreaker.assertCanExecute();
  if (process.env.LIVE_TRADING_ENABLED!=="true") throw new Error("Live trading is disabled. LIVE_TRADING_ENABLED must remain false until separately approved.");
  if (process.env.AUTOARB_BROADCAST_APPROVED!=="I_AUTHORIZE_THIS_TRANSACTION") throw new Error("Explicit per-session broadcast approval is required.");
  throw new Error("Broadcast is intentionally not implemented in this release. Review and audit are required first.");
}

module.exports={buildTradeTransaction,simulateTrade,submitTrade,recordTransactionReceipt,checkBurnerGasBalance};
