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
    "AutoArb quote scanner started; read-only mode, no transaction submission");

  async function scanOnce() {
    for (const pair of config.pairs) {
      if (!ethers.isAddress(pair.tokenIn) || !ethers.isAddress(pair.tokenOut)) {
        log.warn({ pair: pair.symbol }, "Pair skipped: configure valid token addresses in config/pairs.json");
        continue;
      }
      const amountIn = ethers.parseUnits(String(pair.amountIn), pair.decimalsIn);
      const buyQuotes = [];
      for (const venue of venues) {
        const fees = venue.adapter === "algebra-v1-quoter" ? [null] : pair.uniswapFeeTiers;
        for (const fee of fees) {
          try {
            const q = await quote(provider, venue, pair, fee, amountIn);
            if (q.amountOut > 0n) buyQuotes.push({ venue, fee, amountOut: q.amountOut });
          } catch (error) {
            log.debug({ venue: venue.id, fee, error: error.shortMessage || error.message }, "Forward quote unavailable");
          }
        }
      }

      const routes = [];
      for (const buy of buyQuotes) {
        const reversePair = {
          tokenIn: pair.tokenOut,
          tokenOut: pair.tokenIn
        };
        for (const sellVenue of venues) {
          if (sellVenue.id === buy.venue.id) continue;
          const fees = sellVenue.adapter === "algebra-v1-quoter" ? [null] : pair.uniswapFeeTiers;
          for (const sellFee of fees) {
            try {
              const sell = await quote(provider, sellVenue, reversePair, sellFee, buy.amountOut);
              const profit = sell.amountOut - amountIn;
              if (profit > 0n) routes.push({
                buyVenue: buy.venue.id,
                buyFee: buy.fee,
                sellVenue: sellVenue.id,
                sellFee,
                expectedReturn: sell.amountOut,
                grossProfit: profit,
                grossProfitBps: Number(profit * 10000n / amountIn)
              });
            } catch (error) {
              log.debug({ venue: sellVenue.id, fee: sellFee, error: error.shortMessage || error.message }, "Reverse quote unavailable");
            }
          }
        }
      }
      const minGrossSpreadBps = Number(config.minGrossSpreadBps ?? 0);
      if (!Number.isFinite(minGrossSpreadBps) || minGrossSpreadBps < 0) {
        throw new Error("minGrossSpreadBps must be a non-negative number");
      }
      const eligibleRoutes = routes.filter(route => route.grossProfitBps >= minGrossSpreadBps);
      eligibleRoutes.sort((a, b) => a.grossProfit > b.grossProfit ? -1 : a.grossProfit < b.grossProfit ? 1 : 0);
      if (eligibleRoutes.length) {\n        const best = eligibleRoutes[0];
        log.info({
          pair: pair.symbol,
          buyVenue: best.buyVenue,
          buyFee: best.buyFee,
          sellVenue: best.sellVenue,
          sellFee: best.sellFee,
          amountIn: amountIn.toString(),
          expectedReturn: best.expectedReturn.toString(),
          grossProfit: best.grossProfit.toString(),
          grossProfitBps: best.grossProfitBps,
          candidateRoutes: eligibleRoutes.length,\n          minGrossSpreadBps,
          warning: "Gross quote only: gas, flash-loan fee, MEV, slippage and execution risk are not deducted"
        }, "Positive gross arbitrage quote candidate");
      } else {
        log.info({ pair: pair.symbol, forwardQuotes: buyQuotes.length, positiveGrossRoutes: routes.length, minGrossSpreadBps }, "No route met the minimum gross spread threshold");
      }
    }
  }

  const pollIntervalMs = Number(config.pollIntervalMs || 12000);
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 1000) throw new Error("pollIntervalMs must be an integer of at least 1000ms");
  const runLoop = async () => {
    try { await scanOnce(); }
    catch (error) { log.error({ error: error.message }, "Scan cycle failed"); }
    finally { setTimeout(runLoop, pollIntervalMs); }
  };
  await runLoop();
}

main().catch(error => {
  log.error({ error: error.message }, "AutoArb scanner failed");
  process.exitCode = 1;
});
