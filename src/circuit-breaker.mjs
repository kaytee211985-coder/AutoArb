export class CircuitBreaker {
  constructor({ minBalanceWei, maxConsecutiveReverts = 3, store = null }) {
    if (typeof minBalanceWei !== "bigint" || minBalanceWei < 0n) throw new TypeError("minBalanceWei must be a non-negative bigint");
    if (!Number.isInteger(maxConsecutiveReverts) || maxConsecutiveReverts < 1) throw new TypeError("maxConsecutiveReverts must be positive");
    this.minBalanceWei = minBalanceWei;
    this.maxConsecutiveReverts = maxConsecutiveReverts;
    this.store = store;
    const saved = store?.load?.();
    this.consecutiveReverts = saved?.consecutiveReverts ?? 0;
    this.halted = saved?.halted ?? false;
    this.reason = saved?.reason ?? null;
  }
  persist() {
    this.store?.save?.({ halted:this.halted, consecutiveReverts:this.consecutiveReverts, reason:this.reason });
  }
  trip(reason) {
    this.halted = true;
    this.reason = reason;
    this.persist();
  }
  assertCanExecute() {
    if (this.halted) throw new Error(`CIRCUIT_BREAKER_OPEN:${this.reason}`);
  }
  checkBalance(balanceWei) {
    if (typeof balanceWei !== "bigint" || balanceWei < 0n) throw new TypeError("balanceWei must be non-negative bigint");
    if (balanceWei < this.minBalanceWei) this.trip("BURNER_BALANCE_BELOW_GAS_THRESHOLD");
    return !this.halted;
  }
  recordReceipt(receipt) {
    if (!receipt || ![0,1,0n,1n].includes(receipt.status)) throw new TypeError("Mined receipt with status 0 or 1 required");
    if (receipt.status === 0 || receipt.status === 0n) {
      this.consecutiveReverts++;
      if (this.consecutiveReverts >= this.maxConsecutiveReverts) this.trip("THREE_CONSECUTIVE_TRANSACTION_REVERTS");
    } else this.consecutiveReverts = 0;
    this.persist();
    return { halted:this.halted, consecutiveReverts:this.consecutiveReverts, reason:this.reason };
  }
}
export function parseEth(value = "0.005") {
  if (typeof value !== "string" || !/^\d+(\.\d{1,18})?$/.test(value)) throw new Error("MIN_BURNER_ETH_BALANCE must be decimal ETH with up to 18 places");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 10n**18n + BigInt((fraction+"0".repeat(18)).slice(0,18));
}
