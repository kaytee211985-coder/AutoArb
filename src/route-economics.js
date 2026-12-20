"use strict";

function assertNonNegativeBigInt(name, value) {
  if (typeof value !== "bigint" || value < 0n) {
    throw new TypeError(`${name} must be a non-negative bigint`);
  }
}

function calculateGasCost({ gasUnits, gasPriceWei, safetyMultiplierBps = 15000n }) {
  assertNonNegativeBigInt("gasUnits", gasUnits);
  assertNonNegativeBigInt("gasPriceWei", gasPriceWei);
  assertNonNegativeBigInt("safetyMultiplierBps", safetyMultiplierBps);
  return gasUnits * gasPriceWei * safetyMultiplierBps / 10000n;
}

function calculateFlashLoanFee({ amount, feePercentage }) {
  assertNonNegativeBigInt("amount", amount);
  assertNonNegativeBigInt("feePercentage", feePercentage);
  if (feePercentage > 10n ** 18n) throw new RangeError("feePercentage cannot exceed 100%");
  return amount * feePercentage / 10n ** 18n;
}

function calculateSlippageReserve({ amount, slippageBps }) {
  assertNonNegativeBigInt("amount", amount);
  assertNonNegativeBigInt("slippageBps", slippageBps);
  if (slippageBps > 1000n) throw new RangeError("slippageBps cannot exceed 1000 bps");
  return amount * slippageBps / 10000n;
}

/**
 * All amounts must be in the same output-token base units.
 * Missing costs deliberately block a profitability conclusion.
 */
function evaluateRouteCosts({ grossProfit, gasCost, flashLoanFee, slippageReserve, otherCosts = 0n }) {
  const required = { grossProfit, gasCost, flashLoanFee, slippageReserve, otherCosts };
  const missing = Object.entries(required).filter(([, value]) => value === null || value === undefined).map(([key]) => key);
  if (missing.length) return { status: "incomplete", missing, netProfit: null };

  for (const [key, value] of Object.entries(required)) assertNonNegativeBigInt(key, value);
  const totalCosts = gasCost + flashLoanFee + slippageReserve + otherCosts;
  const netProfit = grossProfit - totalCosts;
  return {
    status: netProfit > 0n ? "positive" : netProfit === 0n ? "breakeven" : "negative",
    grossProfit, totalCosts, netProfit
  };
}

module.exports = { calculateGasCost, calculateFlashLoanFee, calculateSlippageReserve, evaluateRouteCosts };
