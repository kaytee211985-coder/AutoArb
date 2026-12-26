"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { CircuitBreaker, createCircuitBreaker } = require("../src/circuit-breaker");

test("opens after three consecutive reverted transaction receipts", () => {
  const breaker = new CircuitBreaker({ minBalanceWei: 1n });
  breaker.recordReceipt({ status: 0 });
  breaker.recordReceipt({ status: 0n });
  assert.equal(breaker.halted, false);
  breaker.recordReceipt({ status: 0 });
  assert.equal(breaker.halted, true);
  assert.throws(() => breaker.assertCanExecute(), /CIRCUIT_BREAKER_OPEN/);
});

test("a successful receipt resets the consecutive revert counter", () => {
  const breaker = new CircuitBreaker({ minBalanceWei: 1n });
  breaker.recordReceipt({ status: 0 });
  breaker.recordReceipt({ status: 0 });
  breaker.recordReceipt({ status: 1 });
  breaker.recordReceipt({ status: 0 });
  assert.equal(breaker.consecutiveReverts, 1);
  assert.equal(breaker.halted, false);
});

test("opens when burner balance falls below configured threshold", () => {
  const breaker = new CircuitBreaker({ minBalanceWei: 5n });
  assert.equal(breaker.checkBalance(5n), true);
  assert.equal(breaker.checkBalance(4n), false);
  assert.equal(breaker.reason, "BURNER_BALANCE_BELOW_GAS_THRESHOLD");
  assert.throws(() => breaker.assertCanExecute(), /BURNER_BALANCE_BELOW_GAS_THRESHOLD/);
});

test("parses configured ETH threshold and rejects malformed values", () => {
  const breaker = createCircuitBreaker({ MIN_BURNER_ETH_BALANCE: "0.0125" });
  assert.equal(breaker.minBalanceWei, 12500000000000000n);
  assert.throws(() => createCircuitBreaker({ MIN_BURNER_ETH_BALANCE: "1e-3" }), /MIN_BURNER_ETH_BALANCE/);
});

test("does not accept pending transactions as mined receipts", () => {
  const breaker = new CircuitBreaker({ minBalanceWei: 0n });
  assert.throws(() => breaker.recordReceipt({}), /mined transaction receipt/);
});
