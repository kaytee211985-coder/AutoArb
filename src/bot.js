require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");
const pino = require("pino");
const { registry, enabledVenues, verifyVenueCode, quote } = require("./venues");

const log = pino({ level: process.env.LOG_LEVEL || "info" });
const pairFile = process.env.PAIRS_CONFIG || path.join(__dirname, "../config/pairs.json");
const config = JSON.parse(fs.readFileSync(pairFile, "utf8"));

async function main() {
  const rpc = process.env.ARB_RPC_URL;
  if (!rpc) throw new Error("ARB_RPC_URL is required.");
  const provider = new ethers.JsonRpcProvider(rpc);
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(registry.chainId)) {
    throw new Error(`Wrong chain: expected ${registry.chainId}, got ${network.chainId}`);
  }
  const venues = enabledVenues();
  if (!venues.length) throw new Error("No verified DEX venues are enabled.");
  for (const venue of venues) {
    await verifyVenueCode(provider, venue);
    log.info({ venue: venue.id }, "Venue router and quoter bytecode verified");
  }
  log.info({ chainId: network.chainId.toString(), venues: venues.map(v => v.id), pairs: config.pairs.length },
    "AutoArb quote scanner started; read-only mode, transaction submission is not implemented in this scanner");

  async function scanOnce() {
    for (const pair of config.pairs) {
      if (!ethers.isAddress(pair.tokenIn) || !ethers.isAddress(pair.tokenOut)) {
        log.warn({ pair: pair.symbol }, "Pair skipped: set valid tokenIn and tokenOut addresses in config/pairs.json");
        continue;
      }
      const amountIn = ethers.parseUnits(String(pair.amountIn), pair.decimalsIn);
      const quotes = [];
      for (const venue of venues) {
        const fees = venue.adapter === "algebra-v1-quoter" ? [null] : pair.uniswapFeeTiers;
        for (const fee of fees) {
          try {
            const result = await quote(provider, venue, pair, fee, amountIn);
            quotes.push({ venue: venue.id, fee, amountOut: result.amountOut, gasEstimate: result.gasEstimate });
          } catch (error) {
            log.debug({ venue: venue.id, fee, error: error.shortMessage || error.message }, "Quote unavailable");
          }
        }
      }
      quotes.sort((a, b) => a.amountOut > b.amountOut ? -1 : a.amountOut < b.amountOut ? 1 : 0);
      if (quotes.length >= 2) {
        const best = quotes[0];
        const worst = quotes[quotes.length - 1];
        const spreadBps = worst.amountOut > 0n ? Number((best.amountOut - worst.amountOut) * 10000n / worst.amountOut) : 0;
        log.info({
          pair: pair.symbol,
          bestVenue: best.venue,
          bestFee: best.fee,
          bestAmountOut: best.amountOut.toString(),
          lowestAmountOut: worst.amountOut.toString(),
          quoteSpreadBps: spreadBps,
          quoteCount: quotes.length
        }, "Cross-venue quote comparison");
      } else {
        log.warn({ pair: pair.symbol, quoteCount: quotes.length }, "Insufficient successful quotes to compare");
      }
    }
  }

  await scanOnce();
  setInterval(() => scanOnce().catch(error => log.error({ error: error.message }, "Scan cycle failed")), config.pollIntervalMs || 12000);
}

main().catch(error => {
  log.error({ error: error.message }, "AutoArb scanner failed");
  process.exitCode = 1;
});
