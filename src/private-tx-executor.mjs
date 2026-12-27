import { ethers } from "ethers";
import { CircuitBreaker, parseEth } from "./circuit-breaker.mjs";
import { FileCircuitBreakerStore } from "./circuit-breaker-store.mjs";

const SEQUENCER_URL = "https://arb1-sequencer.arbitrum.io/rpc";
const AUTHORIZATION = "I_AUTHORIZE_THIS_TRANSACTION";

function assertPrivateSequencerUrl(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.hostname !== "arb1-sequencer.arbitrum.io" ||
      url.pathname !== "/rpc" || url.username || url.password || url.search || url.hash || url.port) {
    throw new Error("Private transaction endpoint must be the exact Arbitrum One direct sequencer HTTPS endpoint; public fallback is prohibited");
  }
  return url.toString();
}

async function sendRawToPrivateEndpoint(url, rawTx, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc:"2.0", id:1, method:"eth_sendRawTransaction", params:[rawTx] })
  });
  if (!response.ok) throw new Error(`Private sequencer HTTP error: ${response.status}`);
  const payload = await response.json();
  if (payload.error) throw new Error(`Private sequencer rejected transaction: ${payload.error.message || "unknown RPC error"}`);
  if (typeof payload.result !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(payload.result)) {
    throw new Error("Private sequencer returned an invalid transaction hash");
  }
  const locallyComputedHash = ethers.keccak256(rawTx);
  if (payload.result.toLowerCase() !== locallyComputedHash.toLowerCase()) {
    throw new Error("Private sequencer transaction hash does not match locally signed raw transaction");
  }
  return payload.result;
}

/**
 * One-shot, fail-closed Arbitrum One transaction submitter.
 * Read RPC is used only for state/nonce/fees/balance/receipt; raw signed bytes
 * are submitted only to the strict direct-sequencer endpoint.
 */
export function createPrivateTransactionExecutor({
  readProvider,
  wallet,
  allowedTarget,
  privateRpcUrl = process.env.PRIVATE_TX_RPC_URL || SEQUENCER_URL,
  circuitBreaker = new CircuitBreaker({ minBalanceWei: parseEth(process.env.MIN_BURNER_ETH_BALANCE || "0.005"), store: new FileCircuitBreakerStore(process.env.AUTOARB_BREAKER_STATE_FILE || "logs/private-executor-breaker.json") }),
  fetchImpl = fetch,
  receiptTimeoutMs = 90_000,
  maxGasLimit = 1_500_000n
}) {
  if (!readProvider || !wallet || typeof wallet.signTransaction !== "function") throw new Error("Read provider and signing wallet are required");
  if (!ethers.isAddress(allowedTarget)) throw new Error("A pinned AutoArb executor contract address is required");
  const endpoint = assertPrivateSequencerUrl(privateRpcUrl);
  let inFlight = false;

  async function execute({ transaction, minBalanceWei = circuitBreaker.minBalanceWei }) {
    if (inFlight) throw new Error("PRIVATE_EXECUTOR_BUSY: concurrent submissions are prohibited");
    inFlight = true;
    try {
      circuitBreaker.assertCanExecute();
      if (process.env.LIVE_TRADING_ENABLED !== "true" || process.env.AUTOARB_PRIVATE_TX_APPROVED !== AUTHORIZATION) {
        throw new Error("LIVE_TRADING_ENABLED and explicit AUTOARB_PRIVATE_TX_APPROVED authorization are required");
      }
      if (!transaction || !ethers.isAddress(transaction.to) || transaction.to.toLowerCase() !== allowedTarget.toLowerCase() || typeof transaction.data !== "string" || !transaction.data.startsWith("0x")) {
        throw new Error("Valid transaction target and calldata are required");
      }
      const network = await readProvider.getNetwork();
      if (network.chainId !== 42161n) throw new Error(`Wrong chain: expected Arbitrum One 42161, got ${network.chainId}`);
      const balance = await readProvider.getBalance(wallet.address);
      circuitBreaker.checkBalance(balance);
      if (circuitBreaker.halted || balance < minBalanceWei) throw new Error("Burner balance below gas reserve; execution blocked");

      const feeData = await readProvider.getFeeData();
      const maxFeePerGas = feeData.maxFeePerGas ?? feeData.gasPrice;
      const maxPriorityFeePerGas = feeData.maxPriorityFeePerGas ?? 0n;
      if (!maxFeePerGas || maxFeePerGas <= 0n) throw new Error("Read RPC did not return usable gas pricing");
      const gasLimit = BigInt(transaction.gasLimit);
      const value = BigInt(transaction.value ?? 0);
      if (value < 0n) throw new Error("Transaction value cannot be negative");
      if (gasLimit <= 0n || gasLimit > maxGasLimit) throw new Error("Transaction gas limit is outside the configured safety cap");
      if (balance < minBalanceWei + gasLimit * maxFeePerGas + value) throw new Error("Insufficient burner balance for maximum gas cost plus protected reserve");
      const nonce = await readProvider.getTransactionCount(wallet.address, "pending");
      const rawTx = await wallet.signTransaction({
        to: transaction.to, data: transaction.data, value,
        chainId: 42161, nonce, type: 2, gasLimit, maxFeePerGas, maxPriorityFeePerGas
      });

      let txHash;
      try {
        txHash = await sendRawToPrivateEndpoint(endpoint, rawTx, fetchImpl);
      } catch (error) {
        // Acceptance may have occurred even if the response was lost. Never retry/fallback.
        circuitBreaker.trip("PRIVATE_SUBMISSION_RESULT_UNKNOWN_OR_REJECTED");
        throw error;
      }

      let receipt;
      try {
        receipt = await readProvider.waitForTransaction(txHash, 1, receiptTimeoutMs);
      } catch (error) {
        circuitBreaker.trip("RECEIPT_MONITOR_FAILED_AFTER_PRIVATE_SUBMISSION");
        throw error;
      }
      if (!receipt) {
        circuitBreaker.trip("RECEIPT_TIMEOUT_UNKNOWN_BROADCAST_STATE");
        throw new Error("No receipt before timeout; breaker opened to prevent duplicate submission");
      }
      circuitBreaker.recordReceipt(receipt);
      const postBalance = await readProvider.getBalance(wallet.address);
      circuitBreaker.checkBalance(postBalance);
      return {
        transactionHash: txHash, blockNumber: receipt.blockNumber,
        status: Number(receipt.status), gasUsed: receipt.gasUsed?.toString(),
        burnerBalanceWei: postBalance.toString(),
        circuitBreaker: { halted:circuitBreaker.halted, consecutiveReverts:circuitBreaker.consecutiveReverts, reason:circuitBreaker.reason }
      };
    } finally {
      inFlight = false;
    }
  }

  return Object.freeze({ execute, endpoint, circuitBreaker, walletAddress: wallet.address, allowedTarget });
}

export { SEQUENCER_URL };
