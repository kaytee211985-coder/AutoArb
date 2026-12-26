"use strict";

const DEFAULT_MIN_BURNER_ETH = "0.005";
const MAX_CONSECUTIVE_REVERTS = 3;

class CircuitBreaker {
  constructor({ minBalanceWei, maxConsecutiveReverts = MAX_CONSECUTIVE_REVERTS } = {}) {
    if (typeof minBalanceWei !== "bigint" || minBalanceWei < 0n) {
      throw new TypeError("minBalanceWei must be a non-negative bigint");
    }
    if (!Number.isInteger(maxConsecutiveReverts) || maxConsecutiveReverts < 1) {
      throw new TypeError("maxConsecutiveReverts must be a positive integer");
    }
    this.minBalanceWei = minBalanceWei;
    this.maxConsecutiveReverts = maxConsecutiveReverts;
    this.consecutiveReverts = 0;
    this.halted = false;
    this.reason = null;
  }

  checkBalance(balanceWei) {
    if (typeof balanceWei !== "bigint" || balanceWei < 0n) {
      throw new TypeError("balanceWei must be a non-negative bigint");
    }
    if (balanceWei < this.minBalanceWei) {
      this.trip("BURNER_BALANCE_BELOW_GAS_THRESHOLD");
    }
    return !this.halted;
  }

  recordReceipt(receipt) {
    if (!receipt || (receipt.status !== 0 && receipt.status !== 0n &&
        receipt.status !== 1 && receipt.status !== 1n)) {
      throw new TypeError("A mined transaction receipt with status 0 or 1 is required");
    }
    if (receipt.status === 0 || receipt.status === 0n) {
      this.consecutiveReverts += 1;
      if (this.consecutiveReverts >= this.maxConsecutiveReverts) {
        this.trip("THREE_CONSECUTIVE_TRANSACTION_REVERTS");
      }
    } else {
      this.consecutiveReverts = 0;
    }
    return { halted: this.halted, consecutiveReverts: this.consecutiveReverts, reason: this.reason };
  }

  trip(reason) {
    this.halted = true;
    this.reason = reason;
  }

  assertCanExecute() {
    if (this.halted) throw new Error(`CIRCUIT_BREAKER_OPEN:${this.reason}`);
  }
}

function createCircuitBreaker(env = process.env) {
  const threshold = env.MIN_BURNER_ETH_BALANCE || DEFAULT_MIN_BURNER_ETH;
  let minBalanceWei;
  try {
    if (!/^\\d+(\\.\\d{1,18})?$/.test(threshold)) throw new Error("invalid decimal");
    const [whole, fraction = ""] = threshold.split(".");
    minBalanceWei = BigInt(whole) * 10n ** 18n + BigInt((fraction + "0".repeat(18)).slice(0, 18));
  } catch {
    throw new Error("MIN_BURNER_ETH_BALANCE must be a decimal ETH amount with up to 18 places");
  }
  return new CircuitBreaker({ minBalanceWei });
}

const circuitBreaker = createCircuitBreaker();

module.exports = { CircuitBreaker, createCircuitBreaker, circuitBreaker };
