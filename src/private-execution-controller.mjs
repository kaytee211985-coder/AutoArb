import { ethers } from "ethers";

/**
 * Narrow bridge from a simulated AutoArb calldata transaction to the separately
 * isolated private sequencer submitter. It never broadcasts itself.
 */
export function createPrivateExecutionController({ readProvider, privateExecutor, gasSafetyBps = 12_000n, maxGasLimit = 1_500_000n }) {
  if (!readProvider || !privateExecutor || typeof privateExecutor.execute !== "function" || !ethers.isAddress(privateExecutor.walletAddress) || !ethers.isAddress(privateExecutor.allowedTarget)) {
    throw new Error("Read provider and private transaction executor are required");
  }
  if (gasSafetyBps < 10_000n || gasSafetyBps > 20_000n) throw new Error("gasSafetyBps must be between 10000 and 20000");

  async function simulateAndExecute({ from, transaction }) {
    if (!ethers.isAddress(from) || from.toLowerCase() !== privateExecutor.walletAddress.toLowerCase() || !transaction || !ethers.isAddress(transaction.to) || transaction.to.toLowerCase() !== privateExecutor.allowedTarget.toLowerCase() || typeof transaction.data !== "string") {
      throw new Error("Valid sender and encoded transaction are required");
    }
    const network = await readProvider.getNetwork();
    if (network.chainId !== 42161n) throw new Error("Private execution controller only supports Arbitrum One");
    const [callResult, estimate] = await Promise.all([
      readProvider.call({ from, to: transaction.to, data: transaction.data, value: transaction.value ?? 0 }),
      readProvider.estimateGas({ from, to: transaction.to, data: transaction.data, value: transaction.value ?? 0 })
    ]);
    if (!callResult || typeof callResult !== "string") throw new Error("Simulation returned no valid call result");
    const gasLimit = (estimate * gasSafetyBps + 9_999n) / 10_000n;
    if (gasLimit > maxGasLimit) throw new Error("Simulated gas exceeds private executor gas cap");
    const submitted = await privateExecutor.execute({
      transaction: { to: transaction.to, data: transaction.data, value: transaction.value ?? 0, gasLimit }
    });
    return { simulation: { gasEstimate: estimate.toString(), gasLimit: gasLimit.toString() }, execution: submitted };
  }

  return Object.freeze({ simulateAndExecute });
}
