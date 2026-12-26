#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const require = createRequire(path.join(ROOT, "package.json"));
const { ethers } = require("ethers");

const ROOT = process.env.AUTOARB_ROOT || process.cwd();
const SIM_FILE = path.resolve(ROOT, process.env.SIM_RESULTS_FILE || "logs/sim_results.json");
const RPC_HEALTH_FILE = path.resolve(ROOT, process.env.RPC_HEALTH_FILE || "logs/rpc-health.json");
const DEX_FILE = path.resolve(ROOT, process.env.DEX_REGISTRY_FILE || "config/dexes.arbitrum.json");
const BASELINE_FILE = path.resolve(ROOT, process.env.ROUTER_BASELINE_FILE || "config/router-baseline.json");
const WINDOW_MS = 24 * 60 * 60 * 1000;
const LATENCY_LIMIT_MS = 250;

function readJson(file, required = false) {
  if (!fs.existsSync(file)) {
    if (required) throw new Error(`Required file not found: ${path.relative(ROOT, file)}`);
    return null;
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}
function rowsOf(value) {
  if (Array.isArray(value)) return value;
  if (value && Array.isArray(value.results)) return value.results;
  if (value && Array.isArray(value.records)) return value.records;
  if (value && Array.isArray(value.simulations)) return value.simulations;
  if (value && Array.isArray(value.opportunities)) return value.opportunities;
  return value && typeof value === "object" ? [value] : [];
}
function timestampOf(row) {
  const raw = row.timestamp ?? row.createdAt ?? row.time ?? row.ts;
  if (typeof raw === "number") return raw < 1e12 ? raw * 1000 : raw;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) ? parsed : NaN;
}
function numberOf(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}
function spreadBps(row) {
  for (const key of ["netProfitBps", "netSpreadBps", "spreadBps", "grossProfitBps", "profitBps"]) {
    const n = numberOf(row[key] ?? row.economics?.[key]);
    if (n !== null) return n;
  }
  const gross = numberOf(row.grossProfit);
  const amount = numberOf(row.amountIn);
  if (gross !== null && amount > 0) return gross / amount * 10000;
  return null;
}
function gasCost(row) {
  const usd = numberOf(row.gasCostUsd ?? row.gasCostUSD);
  if (usd !== null) return { value: usd, unit: "USD" };
  const eth = numberOf(row.gasCostEth ?? row.gasCostETH);
  if (eth !== null) return { value: eth, unit: "ETH" };
  const wei = row.gasCostWethWei ?? row.gasCostWei;
  if (wei !== undefined && wei !== null) {
    try { return { value: Number(BigInt(wei)) / 1e18, unit: "WETH" }; } catch {}
  }
  return null;
}
function isWin(row) {
  const status = String(row.status ?? row.result ?? row.outcome ?? row.simulationStatus ?? "").toLowerCase();
  if (["success", "succeeded", "win", "passed", "1", "true"].includes(status)) return true;
  if (["failed", "failure", "revert", "reverted", "loss", "0", "false"].includes(status)) return false;
  if (row.success === true || row.profitable === true) return true;
  if (row.success === false || row.reverted === true) return false;
  return null;
}
function addressMap(registry) {
  const map = {};
  for (const venue of registry?.venues ?? []) {
    if (venue.router && ethers.isAddress(venue.router)) map[venue.id] = ethers.getAddress(venue.router);
  }
  return map;
}
async function routerAudit(registry, baseline) {
  const current = addressMap(registry);
  const previous = baseline?.routers ?? {};
  const changes = [];
  for (const [venue, address] of Object.entries(current)) {
    if (!previous[venue]) changes.push({ venue, type: "NO_BASELINE", current: address });
    else if (ethers.getAddress(previous[venue].address ?? previous[venue]) !== address) {
      changes.push({ venue, type: "ROUTER_ADDRESS_CHANGED", previous: previous[venue].address ?? previous[venue], current: address });
    }
  }
  for (const venue of Object.keys(previous)) {
    if (!current[venue]) changes.push({ venue, type: "ROUTER_REMOVED_FROM_REGISTRY", previous: previous[venue].address ?? previous[venue] });
  }

  const rpcUrl = process.env.ARB_RPC_URL || process.env.RPC_URL;
  if (!rpcUrl) return { changes, codeChecks: [], note: "No ARB_RPC_URL/RPC_URL; runtime bytecode upgrade checks skipped." };
  const provider = new ethers.JsonRpcProvider(rpcUrl, 42161, { staticNetwork: true });
  const codeChecks = [];
  try {
    const network = await provider.getNetwork();
    if (network.chainId !== 42161n) throw new Error(`RPC chain ID mismatch: ${network.chainId}`);
    for (const [venue, address] of Object.entries(current)) {
      const code = await provider.getCode(address);
      const codeHash = code === "0x" ? null : ethers.keccak256(code);
      const expected = previous[venue]?.codeHash;
      if (!codeHash) codeChecks.push({ venue, address, status: "NO_RUNTIME_CODE" });
      else if (expected && expected.toLowerCase() !== codeHash.toLowerCase()) {
        codeChecks.push({ venue, address, status: "RUNTIME_BYTECODE_CHANGED", previousCodeHash: expected, currentCodeHash: codeHash });
      } else {
        codeChecks.push({ venue, address, status: expected ? "UNCHANGED" : "NO_CODEHASH_BASELINE", currentCodeHash: codeHash });
      }
    }
  } finally {
    provider.destroy();
  }
  return { changes, codeChecks };
}
function buildReport() {
  const now = Date.now();
  const simDoc = readJson(SIM_FILE);
  const rpcDoc = readJson(RPC_HEALTH_FILE);
  const registry = readJson(DEX_FILE, true);
  const simRows = rowsOf(simDoc).filter(row => {
    const ts = timestampOf(row);
    return Number.isFinite(ts) && ts >= now - WINDOW_MS && ts <= now + 60_000;
  });
  const ranked = simRows.map(row => ({ row, bps: spreadBps(row) })).filter(x => x.bps !== null)
    .sort((a, b) => b.bps - a.bps).slice(0, 5);
  const gas = simRows.map(gasCost).filter(Boolean);
  const gasUnits = [...new Set(gas.map(x => x.unit))];
  const avgGas = gas.length && gasUnits.length === 1
    ? { value: gas.reduce((s, x) => s + x.value, 0) / gas.length, unit: gasUnits[0], samples: gas.length }
    : { value: null, unit: gasUnits.length ? "mixed units" : "unavailable", samples: gas.length };
  const outcomes = simRows.map(isWin).filter(x => x !== null);
  const winRate = outcomes.length ? outcomes.filter(Boolean).length / outcomes.length * 100 : null;

  const rpcRows = rowsOf(rpcDoc).filter(row => {
    const ts = timestampOf(row);
    return Number.isFinite(ts) && ts >= now - WINDOW_MS && ts <= now + 60_000;
  });
  const latencies = rpcRows.map(row => numberOf(row.latencyMs ?? row.latency_ms ?? row.latency)).filter(x => x !== null);
  const slow = latencies.filter(x => x > LATENCY_LIMIT_MS);
  const routerBaseline = readJson(BASELINE_FILE);
  return {
    generatedAt: new Date(now).toISOString(),
    windowHours: 24,
    sourceFiles: { simulations: path.relative(ROOT, SIM_FILE), rpcHealth: path.relative(ROOT, RPC_HEALTH_FILE), dexRegistry: path.relative(ROOT, DEX_FILE), routerBaseline: path.relative(ROOT, BASELINE_FILE) },
    simulations: {
      recordsInWindow: simRows.length,
      top5Spreads: ranked.map(({ row, bps }) => ({
        timestamp: row.timestamp ?? row.createdAt ?? null,
        pair: row.pair ?? row.symbol ?? row.tokenPair ?? "unknown pair",
        route: [row.buyVenue ?? row.buyDex, row.sellVenue ?? row.sellDex].filter(Boolean).join(" -> ") || row.route || "not recorded",
        spreadBps: bps,
        netProfit: row.netProfit ?? row.netProfitWethWei ?? row.profit ?? null,
        status: row.status ?? row.result ?? row.simulationStatus ?? "not recorded"
      })),
      averageGasCost: avgGas,
      winRatePercent: winRate,
      classifiedSimulationOutcomes: outcomes.length
    },
    rpc: {
      samplesInWindow: rpcRows.length,
      latencySamples: latencies.length,
      averageLatencyMs: latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : null,
      maxLatencyMs: latencies.length ? Math.max(...latencies) : null,
      over250msSamples: slow.length,
      alert: slow.length > 0
    },
    routerBaselineAvailable: Boolean(routerBaseline),
    routerAuditPending: true
  };
}
async function main() {
  if (process.argv.includes("--init-router-baseline")) {
    const registry = readJson(DEX_FILE, true);
    const rpcUrl = process.env.ARB_RPC_URL || process.env.RPC_URL;
    if (!rpcUrl) throw new Error("Set ARB_RPC_URL or RPC_URL to initialize runtime router code-hash baseline.");
    const provider = new ethers.JsonRpcProvider(rpcUrl, 42161, { staticNetwork: true });
    const network = await provider.getNetwork();
    if (network.chainId !== 42161n) throw new Error("Baseline initialization requires Arbitrum One chain ID 42161.");
    const routers = {};
    for (const venue of registry.venues ?? []) {
      if (!venue.router || !ethers.isAddress(venue.router)) continue;
      const address = ethers.getAddress(venue.router);
      const code = await provider.getCode(address);
      if (code === "0x") throw new Error(`Router ${venue.id} has no runtime bytecode at ${address}`);
      routers[venue.id] = { address, codeHash: ethers.keccak256(code) };
    }
    fs.mkdirSync(path.dirname(BASELINE_FILE), { recursive: true });
    fs.writeFileSync(BASELINE_FILE, JSON.stringify({ chainId: 42161, capturedAt: new Date().toISOString(), routers }, null, 2) + "\n", { flag: "wx" });
    provider.destroy();
    console.log(`Created read-only router baseline: ${path.relative(ROOT, BASELINE_FILE)}`);
    return;
  }
  const report = buildReport();
  const rpcUrl = process.env.ARB_RPC_URL || process.env.RPC_URL;
  const baseline = readJson(BASELINE_FILE);
  const audit = await routerAudit(readJson(DEX_FILE, true), baseline);
  report.routerAuditPending = false;
  report.routerAudit = audit;
  report.alerts = [];
  if (!fs.existsSync(SIM_FILE)) report.alerts.push("SIM_RESULTS_MISSING");
  else if (report.simulations.recordsInWindow === 0) report.alerts.push("NO_SIMULATION_RECORDS_IN_LAST_24H");
  if (!fs.existsSync(RPC_HEALTH_FILE)) report.alerts.push("RPC_HEALTH_METRICS_MISSING");
  else if (report.rpc.samplesInWindow === 0) report.alerts.push("NO_RPC_HEALTH_SAMPLES_IN_LAST_24H");
  if (report.rpc.alert) report.alerts.push("RPC_LATENCY_OVER_250MS");
  if (!baseline) report.alerts.push("ROUTER_BASELINE_MISSING; address/upgrade comparison incomplete");
  for (const change of audit.changes) if (change.type !== "NO_BASELINE") report.alerts.push(change.type + ":" + change.venue);
  for (const check of audit.codeChecks) if (["NO_RUNTIME_CODE", "RUNTIME_BYTECODE_CHANGED"].includes(check.status)) report.alerts.push(check.status + ":" + check.venue);
  if (!rpcUrl) report.alerts.push("RPC_URL_NOT_SET; runtime bytecode checks skipped");
  console.log(JSON.stringify(report, null, 2));
}
main().catch(error => { console.error(`flash-arb-supervisor: ${error.message}`); process.exitCode = 1; });
