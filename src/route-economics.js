"use strict";

/**
 * Conservative accounting helper. All values must use the same output-token
 * base units. Missing cost inputs deliberately produce an incomplete result.
 */
function evaluateRouteCosts({
  grossProfit,
  gasCost,
  flashLoanFee,
  slippageReserve,
  otherCosts = 0n
}) {
  const required = { grossProfit, gasCost, flashLoanFee, slippageReserve, otherCosts };
  const missing = Object.entries(required)
    .filter(([, value]) => value === null || value === undefined)
    .map(([key]) => key);
  if (missing.length) {
    return { status: "incomplete", missing, netProfit: null };
  }

  for (const [key, value] of Object.entries(required)) {
    if (typeof value !== "bigint" || value < 0n) {
      throw new TypeError(`${key} must be a non-negative bigint in output-token base units`);
    }
  }

  const totalCosts = gasCost + flashLoanFee + slippageReserve + otherCosts;
  const netProfit = grossProfit - totalCosts;
  return {
    status: netProfit > 0n ? "positive" : netProfit === 0n ? "breakeven" : "negative",
    grossProfit,
    totalCosts,
    netProfit
  };
}

module.exports = { evaluateRouteCosts };
