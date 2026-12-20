"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { evaluateRouteCosts } = require("../src/route-economics");

test("missing cost data blocks a profitability conclusion", () => {
  const result = evaluateRouteCosts({
    grossProfit: 1000n,
    gasCost: 100n,
    flashLoanFee: null,
    slippageReserve: 50n
  });
  assert.equal(result.status, "incomplete");
  assert.deepEqual(result.missing, ["flashLoanFee"]);
  assert.equal(result.netProfit, null);
});

test("calculates positive net profit from complete cost inputs", () => {
  const result = evaluateRouteCosts({
    grossProfit: 1000n,
    gasCost: 100n,
    flashLoanFee: 200n,
    slippageReserve: 50n,
    otherCosts: 25n
  });
  assert.equal(result.status, "positive");
  assert.equal(result.totalCosts, 375n);
  assert.equal(result.netProfit, 625n);
});

test("identifies loss-making routes", () => {
  const result = evaluateRouteCosts({
    grossProfit: 100n,
    gasCost: 100n,
    flashLoanFee: 10n,
    slippageReserve: 5n
  });
  assert.equal(result.status, "negative");
  assert.equal(result.netProfit, -15n);
});

test("rejects mixed units/types and negative costs", () => {
  assert.throws(() => evaluateRouteCosts({
    grossProfit: 1000,
    gasCost: 1n,
    flashLoanFee: 1n,
    slippageReserve: 1n
  }), /bigint/);
  assert.throws(() => evaluateRouteCosts({
    grossProfit: 1000n,
    gasCost: -1n,
    flashLoanFee: 1n,
    slippageReserve: 1n
  }), /non-negative/);
});
