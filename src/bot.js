require("dotenv").config();
const fs = require("node:fs");
const path = require("node:path");
const { ethers } = require("ethers");
const pino = require("pino");
const { registry, enabledVenues, verifyVenueCode, quote } = require("./venues");
const { calculateGasCost, calculateFlashLoanFee, calculateSlippageReserve, evaluateRouteCosts } = require("./route-economics");
const { circuitBreaker } = require("./circuit-breaker");

const log = pino({ level: process.env.LOG_LEVEL || "info" });
const pairFile = process.env.PAIRS_CONFIG || path.join(__dirname, "../config/pairs.json");
const config = JSON.parse(fs.readFileSync(pairFile, "utf8"));
const BALANCER_VAULT = "0xBA12222222228d8Ba445958a75a0704d566BF2C8";
const BALANCER_VAULT_ABI = ["function getProtocolFeesCollector() view returns (address)"];
const BALANCER_FEES_ABI = ["function getFlashLoanFeePercentage() view returns (uint256)"];

async function readCostInputs(provider) {
  const [feeData, collectorAddress] = await Promise.all([
    provider.getFeeData(),
    new ethers.Contract(BALANCER_VAULT, BALANCER_VAULT_ABI, provider).getProtocolFeesCollector()
  ]);
  if (!ethers.isAddress(collectorAddress) || collectorAddress === ethers.ZeroAddress) throw new Error("Balancer Vault returned an invalid ProtocolFeesCollector address");
  const feePct = await new ethers.Contract(collectorAddress, BALANCER_FEES_ABI, provider).getFlashLoanFeePercentage();
  const gasPrice = feeData.gasPrice ?? feeData.maxFeePerGas;
  if (gasPrice === null || gasPrice === undefined) throw new Error("RPC did not provide a usable gas price");
  const gasUnits = BigInt(config.estimatedGasUnitsPerRoute);
  const gasSafetyBps = BigInt(config.gasSafetyMultiplierBps ?? 15000);
  const gasCost = (gasUnits * gasPrice * gasSafetyBps) / 10000n;
  const slippageBps = BigInt(config.slippageReserveBps ?? 20);
  if (slippageBps < 0n || slippageBps > 1000n) throw new Error("slippageReserveBps must be between 0 and 1000");
  return { gasCost, feePct, slippageBps, gasPrice };
}

async function main() {
  const rpc = process.env.ARB_RPC_URL;
  if (!rpc) throw new Error("ARB_RPC_URL is required.");
  const provider = new ethers.JsonRpcProvider(rpc);
  const network = await provider.getNetwork();
  if (network.chainId !== BigInt(registry.chainId)) throw new Error(`Wrong chain: expected ${registry.chainId}, got ${network.chainId}`);
  const venues = enabledVenues();
  if (!venues.length) throw new Error("No verified DEX venues are enabled.");
  for (const venue of venues) {
    await verifyVenueCode(provider, venue);
    log.info({ venue: venue.id }, "Venue router and quoter bytecode verified");
  }
  log.info({ chainId: network.chainId.toString(), venues: venues.map(v => v.id), pairs: config.pairs.length }, "AutoArb quote scanner started; read-only mode, no transaction submission");

  const burnerWallet = process.env.PRIVATE_KEY ? new ethers.Wallet(process.env.PRIVATE_KEY) : null;

  async function scanOnce() {
    if (burnerWallet) {
      const burnerBalance = await provider.getBalance(burnerWallet.address);
      const canExecute = circuitBreaker.checkBalance(burnerBalance);
      if (!canExecute) {
        log.fatal({ wallet: burnerWallet.address, balanceWei: burnerBalance.toString(), thresholdWei: circuitBreaker.minBalanceWei.toString(), reason: circuitBreaker.reason }, "Circuit breaker open; execution halted");
        return;
      }
    }
    for (const pair of config.pairs) {
      if (!ethers.isAddress(pair.tokenIn) || !ethers.isAddress(pair.tokenOut)) {
        log.warn({ pair: pair.symbol }, "Pair skipped: invalid token addresses");
        continue;
      }
      const amountIn = ethers.parseUnits(String(pair.amountIn), pair.decimalsIn);
      let costs;
      try { costs = await readCostInputs(provider); }
      catch (error) { log.error({ pair: pair.symbol, error: error.shortMessage || error.message }, "Cost inputs unavailable; net-profit evaluation blocked"); }

      const buyQuotes = [];
      for (const venue of venues) {
        const fees = venue.adapter === "algebra-v1-quoter" ? [null] : pair.uniswapFeeTiers;
        for (const fee of fees) {
          try {
            const q = await quote(provider, venue, pair, fee, amountIn);
            if (q.amountOut > 0n) buyQuotes.push({ venue, fee, amountOut: q.amountOut });
          } catch (error) { log.debug({ venue: venue.id, fee, error: error.shortMessage || error.message }, "Forward quote unavailable"); }
        }
      }

      const routes = [];
      for (const buy of buyQuotes) {
        const reversePair = { tokenIn: pair.tokenOut, tokenOut: pair.tokenIn };
        for (const sellVenue of venues) {
          if (sellVenue.id === buy.venue.id) continue;
          const fees = sellVenue.adapter === "algebra-v1-quoter" ? [null] : pair.uniswapFeeTiers;
          for (const sellFee of fees) {
            try {
              const sell = await quote(provider, sellVenue, reversePair, sellFee, buy.amountOut);
              const profit = sell.amountOut - amountIn;
              if (profit > 0n) routes.push({
                buyVenue: buy.venue.id, buyFee: buy.fee, sellVenue: sellVenue.id, sellFee,
                expectedReturn: sell.amountOut, grossProfit: profit,
                grossProfitBps: Number(profit * 10000n / amountIn)
              });
            } catch (error) { log.debug({ venue: sellVenue.id, fee: sellFee, error: error.shortMessage || error.message }, "Reverse quote unavailable"); }
          }
        }
      }

      const minGrossSpreadBps = Number(config.minGrossSpreadBps ?? 0);
      if (!Number.isFinite(minGrossSpreadBps) || minGrossSpreadBps < 0) throw new Error("minGrossSpreadBps must be a non-negative number");
      const eligible = routes.filter(route => route.grossProfitBps >= minGrossSpreadBps);
      if (!eligible.length) {
        log.info({ pair: pair.symbol, forwardQuotes: buyQuotes.length, positiveGrossRoutes: routes.length, minGrossSpreadBps }, "No route met minimum gross spread");
        continue;
      }

      const ranked = eligible.map(route => {
        if (!costs) return { ...route, economics: { status: "incomplete", missing: ["gasPrice", "flashLoanFeePercentage"], netProfit: null } };
        const flashLoanFee = amountIn * costs.feePct / 10n ** 18n;
        const slippageReserve = amountIn * costs.slippageBps / 10000n;
        const economics = evaluateRouteCosts({ grossProfit: route.grossProfit, gasCost: costs.gasCost, flashLoanFee, slippageReserve });
        return { ...route, economics };
      }).sort((a, b) => {
        if (a.economics.netProfit === null) return 1;
        if (b.economics.netProfit === null) return -1;
        return a.economics.netProfit > b.economics.netProfit ? -1 : a.economics.netProfit < b.economics.netProfit ? 1 : 0;
      });

      const best = ranked[0];
      log.info({
        pair: pair.symbol, buyVenue: best.buyVenue, buyFee: best.buyFee,
        sellVenue: best.sellVenue, sellFee: best.sellFee,
        amountIn: amountIn.toString(), expectedReturn: best.expectedReturn.toString(),
        grossProfit: best.grossProfit.toString(), grossProfitBps: best.grossProfitBps,
        gasCostWethWei: costs?.gasCost.toString() ?? null,
        gasPriceWei: costs?.gasPrice.toString() ?? null,
        balancerFlashLoanFeePercentage: costs?.feePct.toString() ?? null,
        slippageReserveBps: costs?.slippageBps.toString() ?? null,
        netProfitWethWei: best.economics.netProfit?.toString() ?? null,
        economicsStatus: best.economics.status, missingCosts: best.economics.missing ?? [],
        candidateRoutes: ranked.length,
        warning: "Estimated only: gas units are a configurable reserve, not transaction simulation; MEV and execution failure are not modeled."
      }, "Route economics evaluated; read-only only");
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

main().catch(error => { log.error({ error: error.message }, "AutoArb scanner failed"); process.exitCode = 1; });
