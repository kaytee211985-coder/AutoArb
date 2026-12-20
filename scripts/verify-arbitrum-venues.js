"use strict";
require("dotenv").config();
const { ethers } = require("ethers");
const fs = require("node:fs");
const path = require("node:path");

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "../config/dexes.arbitrum.json"), "utf8"));
const pairConfig = JSON.parse(fs.readFileSync(path.join(__dirname, "../config/pairs.json"), "utf8"));
const pair = pairConfig.pairs[0];
const V3_FACTORY = new ethers.Interface(["function getPool(address,address,uint24) view returns (address)"]);
const ALGEBRA_FACTORY = new ethers.Interface(["function poolByPair(address,address) view returns (address)"]);
const V3_QUOTER = new ethers.Interface(["function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96)) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)"]);
const ALGEBRA_QUOTER = new ethers.Interface(["function quoteExactInputSingle(address tokenIn,address tokenOut,uint256 amountIn,uint160 limitSqrtPrice) returns (uint256 amountOut,uint16 fee)"]);
const ALGEBRA_ROUTER = new ethers.Interface(["function factory() view returns (address)","function WNativeToken() view returns (address)","function exactInputSingle((address tokenIn,address tokenOut,address recipient,uint256 deadline,uint256 amountIn,uint256 amountOutMinimum,uint160 limitSqrtPrice)) payable returns (uint256 amountOut)"]);
const V3_ROUTER = new ethers.Interface(["function exactInputSingle((address tokenIn,address tokenOut,uint24 fee,address recipient,uint256 amountIn,uint256 amountOutMinimum,uint160 sqrtPriceLimitX96)) payable returns (uint256 amountOut)"]);
const EXPECTED_ROUTER_SELECTORS = { "uniswap-v3": "0x04e45aaf", "camelot-v3": "0xbc651188" };

async function main() {
  const rpc = process.env.ARB_RPC_URL;
  if (!rpc) throw new Error("ARB_RPC_URL is required");
  const provider = new ethers.JsonRpcProvider(rpc);
  const network = await provider.getNetwork();
  if (network.chainId !== 42161n) throw new Error(`Expected Arbitrum One (42161), got ${network.chainId}`);
  const amountIn = ethers.parseUnits(String(pair.amountIn), pair.decimalsIn);
  let failures = 0;
  console.log(JSON.stringify({stage:"rpc",chainId:network.chainId.toString(),pair:pair.symbol,amountIn:amountIn.toString()}));
  for (const venue of config.venues) {
    if (!venue.router || !venue.quoter || !venue.factory) {
      console.log(JSON.stringify({venue:venue.id,status:"skipped",reason:"missing deployment address"}));
      continue;
    }
    try {
      const [routerCode,quoterCode,factoryCode] = await Promise.all([
        provider.getCode(venue.router),provider.getCode(venue.quoter),provider.getCode(venue.factory)
      ]);
      if ([routerCode,quoterCode,factoryCode].some(code=>code==="0x")) throw new Error("router, quoter, or factory has no bytecode");
      const algebra = venue.adapter === "algebra-v1-quoter";
      const routerInterface = algebra ? ALGEBRA_ROUTER : V3_ROUTER;
      const swapSelector = routerInterface.getFunction("exactInputSingle").selector;
      const expectedSelector = EXPECTED_ROUTER_SELECTORS[venue.id];
      if (expectedSelector && swapSelector.toLowerCase() !== expectedSelector) throw new Error(`local router ABI selector mismatch: ${swapSelector}`);
      if (!routerCode.toLowerCase().includes(swapSelector.slice(2).toLowerCase())) throw new Error(`deployed router bytecode does not contain exactInputSingle selector ${swapSelector}`);
      let poolFound = false;
      const tested = [];
      const reverseTested = [];
      if (algebra) {
        const routerFactory = await provider.call({to:venue.router,data:ALGEBRA_ROUTER.encodeFunctionData("factory")});
        const [boundFactory] = ALGEBRA_ROUTER.decodeFunctionResult("factory",routerFactory);
        if (boundFactory.toLowerCase() !== venue.factory.toLowerCase()) throw new Error(`router factory mismatch: ${boundFactory}`);
        const nativeData = await provider.call({to:venue.router,data:ALGEBRA_ROUTER.encodeFunctionData("WNativeToken")});
        const [wrappedNative] = ALGEBRA_ROUTER.decodeFunctionResult("WNativeToken",nativeData);
        if (wrappedNative.toLowerCase() !== pair.tokenIn.toLowerCase()) throw new Error(`router WNativeToken mismatch: ${wrappedNative}`);
        const data=ALGEBRA_FACTORY.encodeFunctionData("poolByPair",[pair.tokenIn,pair.tokenOut]);
        const raw=await provider.call({to:venue.factory,data});
        const [pool]=ALGEBRA_FACTORY.decodeFunctionResult("poolByPair",raw);
        if (pool!==ethers.ZeroAddress) {
          poolFound=true;
          const calldata=ALGEBRA_QUOTER.encodeFunctionData("quoteExactInputSingle",[pair.tokenIn,pair.tokenOut,amountIn,0]);
          const result=await provider.call({to:venue.quoter,data:calldata});
          const decoded=ALGEBRA_QUOTER.decodeFunctionResult("quoteExactInputSingle",result);
          tested.push({pool,amountOut:decoded[0].toString(),fee:decoded[1].toString()});
          const reversePoolRaw=await provider.call({to:venue.factory,data:ALGEBRA_FACTORY.encodeFunctionData("poolByPair",[pair.tokenOut,pair.tokenIn])});
          const [reversePool]=ALGEBRA_FACTORY.decodeFunctionResult("poolByPair",reversePoolRaw);
          if(reversePool.toLowerCase()!==pool.toLowerCase()) throw new Error(`reverse pool mismatch: ${reversePool}`);
          const reverseCalldata=ALGEBRA_QUOTER.encodeFunctionData("quoteExactInputSingle",[pair.tokenOut,pair.tokenIn,decoded[0],0]);
          const reverseResult=await provider.call({to:venue.quoter,data:reverseCalldata});
          const reverseDecoded=ALGEBRA_QUOTER.decodeFunctionResult("quoteExactInputSingle",reverseResult);
          reverseTested.push({pool:reversePool,amountOut:reverseDecoded[0].toString(),fee:reverseDecoded[1].toString()});
        }
      } else {
        for (const fee of pair.uniswapFeeTiers) {
          const poolData=V3_FACTORY.encodeFunctionData("getPool",[pair.tokenIn,pair.tokenOut,fee]);
          const poolRaw=await provider.call({to:venue.factory,data:poolData});
          const [pool]=V3_FACTORY.decodeFunctionResult("getPool",poolRaw);
          if (pool===ethers.ZeroAddress) continue;
          poolFound=true;
          const calldata=V3_QUOTER.encodeFunctionData("quoteExactInputSingle",[{tokenIn:pair.tokenIn,tokenOut:pair.tokenOut,amountIn,fee,sqrtPriceLimitX96:0}]);
          const result=await provider.call({to:venue.quoter,data:calldata});
          const decoded=V3_QUOTER.decodeFunctionResult("quoteExactInputSingle",result);
          tested.push({fee,pool,amountOut:decoded[0].toString(),gasEstimate:decoded[3].toString()});
          const reversePoolRaw=await provider.call({to:venue.factory,data:V3_FACTORY.encodeFunctionData("getPool",[pair.tokenOut,pair.tokenIn,fee])});
          const [reversePool]=V3_FACTORY.decodeFunctionResult("getPool",reversePoolRaw);
          if(reversePool.toLowerCase()!==pool.toLowerCase()) throw new Error(`reverse pool mismatch: ${reversePool}`);
          const reverseCalldata=V3_QUOTER.encodeFunctionData("quoteExactInputSingle",[{tokenIn:pair.tokenOut,tokenOut:pair.tokenIn,amountIn:decoded[0],fee,sqrtPriceLimitX96:0}]);
          const reverseResult=await provider.call({to:venue.quoter,data:reverseCalldata});
          const reverseDecoded=V3_QUOTER.decodeFunctionResult("quoteExactInputSingle",reverseResult);
          reverseTested.push({fee,pool:reversePool,amountOut:reverseDecoded[0].toString(),gasEstimate:reverseDecoded[3].toString()});
        }
      }
      if (!poolFound) throw new Error("factory call succeeded but no WETH/USDC pool was found for the tested fee model");
      if (!tested.length) throw new Error("pool exists but quoter call returned no successful quote");
      console.log(JSON.stringify({venue:venue.id,status:"quote-interface-pass",routerBytecode:true,routerExactInputSingleSelector:swapSelector,routerSelectorInRuntimeBytecode:true,factoryBytecode:true,quoterBytecode:true,quotes:tested,reverseQuotes:reverseTested,enabledInScanner:venue.enabled}));
    } catch (error) {
      if (venue.enabled) failures++;
      console.log(JSON.stringify({venue:venue.id,status:venue.enabled?"failed-enabled":"failed-disabled-candidate",enabledInScanner:venue.enabled,error:error.shortMessage||error.message}));
    }
  }
  if (failures) process.exitCode=1;
}
main().catch(error=>{console.error(error.shortMessage||error.message);process.exitCode=1;});
