import test from "node:test";
import assert from "node:assert/strict";
import { createPrivateExecutionController } from "../src/private-execution-controller.mjs";

const from="0x0000000000000000000000000000000000000001";
const to="0x0000000000000000000000000000000000000002";

test("simulation revert prevents private submission",async()=>{
  let called=false;
  const controller=createPrivateExecutionController({
    readProvider:{getNetwork:async()=>({chainId:42161n}),call:async()=>{throw new Error("SIMULATION_REVERT");},estimateGas:async()=>100000n},
    privateExecutor:{walletAddress:from,allowedTarget:to,execute:async()=>{called=true;return {};}}
  });
  await assert.rejects(controller.simulateAndExecute({from,transaction:{to,data:"0x1234"}}),/SIMULATION_REVERT/);
  assert.equal(called,false);
});

test("successful simulation passes padded gas limit to receipt-driven executor",async()=>{
  let received;
  const controller=createPrivateExecutionController({
    readProvider:{getNetwork:async()=>({chainId:42161n}),call:async()=>"0x",estimateGas:async()=>100000n},
    privateExecutor:{walletAddress:from,allowedTarget:to,execute:async(args)=>{received=args;return {status:1};}}
  });
  await controller.simulateAndExecute({from,transaction:{to,data:"0x1234"}});
  assert.equal(received.transaction.gasLimit,120000n);
});

test("rejects non-Arbitrum chain before simulation",async()=>{
  const controller=createPrivateExecutionController({
    readProvider:{getNetwork:async()=>({chainId:1n})},
    privateExecutor:{walletAddress:from,allowedTarget:to,execute:async()=>{throw new Error("must not run");}}
  });
  await assert.rejects(controller.simulateAndExecute({from,transaction:{to,data:"0x"}}),/Arbitrum One/);
});
