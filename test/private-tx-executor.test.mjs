import test from "node:test";
import assert from "node:assert/strict";
import { CircuitBreaker, parseEth } from "../src/circuit-breaker.mjs";
import { createPrivateTransactionExecutor, SEQUENCER_URL } from "../src/private-tx-executor.mjs";

test("breaker opens after three mined reverts and success resets counter",()=>{
  const b=new CircuitBreaker({minBalanceWei:1n});
  b.recordReceipt({status:0}); b.recordReceipt({status:0});
  assert.equal(b.halted,false);
  b.recordReceipt({status:1}); assert.equal(b.consecutiveReverts,0);
  b.recordReceipt({status:0}); b.recordReceipt({status:0}); b.recordReceipt({status:0});
  assert.equal(b.halted,true);
});
test("low balance permanently opens breaker",()=>{
  const b=new CircuitBreaker({minBalanceWei:5n});
  assert.equal(b.checkBalance(5n),true);
  assert.equal(b.checkBalance(4n),false);
  assert.throws(()=>b.assertCanExecute(),/CIRCUIT_BREAKER_OPEN/);
});
test("ETH threshold parser rejects scientific notation",()=>{
  assert.equal(parseEth("0.005"),5000000000000000n);
  assert.throws(()=>parseEth("1e-3"));
});
test("executor rejects public or non-Arbitrum endpoints",()=>{
  const provider={}; const wallet={address:"0x0000000000000000000000000000000000000001",signTransaction:async()=> "0x"};
  assert.throws(()=>createPrivateTransactionExecutor({readProvider:provider,wallet,privateRpcUrl:"https://arb1.arbitrum.io/rpc"}),/direct sequencer/);
});
test("executor requires explicit live and per-session authorization before any RPC call",async()=>{
  const provider={getNetwork:async()=>{throw new Error("must not be called")}};
  const wallet={address:"0x0000000000000000000000000000000000000001",signTransaction:async()=> "0x"};
  const b=new CircuitBreaker({minBalanceWei:0n});
  const ex=createPrivateTransactionExecutor({readProvider:provider,wallet,circuitBreaker:b});
  const oldLive=process.env.LIVE_TRADING_ENABLED, oldApproval=process.env.AUTOARB_PRIVATE_TX_APPROVED;
  delete process.env.LIVE_TRADING_ENABLED; delete process.env.AUTOARB_PRIVATE_TX_APPROVED;
  try { await assert.rejects(ex.execute({transaction:{to:"0x0000000000000000000000000000000000000002",data:"0x",gasLimit:21000n}}),/explicit.*authorization/i); }
  finally { if(oldLive===undefined) delete process.env.LIVE_TRADING_ENABLED; else process.env.LIVE_TRADING_ENABLED=oldLive; if(oldApproval===undefined) delete process.env.AUTOARB_PRIVATE_TX_APPROVED; else process.env.AUTOARB_PRIVATE_TX_APPROVED=oldApproval; }
});
test("sequencer endpoint constant is Arbitrum One direct sequencer",()=>assert.equal(SEQUENCER_URL,"https://arb1-sequencer.arbitrum.io/rpc"));
