const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");

const registry = JSON.parse(fs.readFileSync(path.join(__dirname, "../config/dexes.arbitrum.json"), "utf8"));
const V3_QUOTER_ABI = [
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint24 fee,uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut,uint160 sqrtPriceX96After,uint32 initializedTicksCrossed,uint256 gasEstimate)"
];
const ALGEBRA_QUOTER_ABI = [
  "function quoteExactInputSingle((address tokenIn,address tokenOut,uint256 amountIn,uint160 limitSqrtPrice) params) returns (uint256 amountOut,uint16 fee)"
];

function enabledVenues() {
  return registry.venues.filter(v => v.enabled && v.router && v.quoter);
}

async function verifyVenueCode(provider, venue) {
  const [routerCode, quoterCode] = await Promise.all([
    provider.getCode(venue.router),
    provider.getCode(venue.quoter)
  ]);
  if (routerCode === "0x" || quoterCode === "0x") {
    throw new Error(`${venue.id}: router or quoter has no bytecode on this network`);
  }
  return true;
}

async function quote(provider, venue, pair, fee, amountIn) {
  const abi = venue.adapter === "algebra-v1-quoter" ? ALGEBRA_QUOTER_ABI : V3_QUOTER_ABI;
  const quoter = new ethers.Contract(venue.quoter, abi, provider);
  if (venue.adapter === "algebra-v1-quoter") {
    const params = { tokenIn: pair.tokenIn, tokenOut: pair.tokenOut, amountIn, limitSqrtPrice: 0 };
    const result = await quoter.quoteExactInputSingle.staticCall(params);
    return { amountOut: result.amountOut ?? result[0], gasEstimate: null };
  }
  const params = { tokenIn: pair.tokenIn, tokenOut: pair.tokenOut, amountIn, fee, sqrtPriceLimitX96: 0 };
  const result = await quoter.quoteExactInputSingle.staticCall(params);
  return { amountOut: result.amountOut ?? result[0], gasEstimate: result.gasEstimate ?? result[3] };
}

module.exports = { registry, enabledVenues, verifyVenueCode, quote };
