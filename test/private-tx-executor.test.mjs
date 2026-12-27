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
  assert.throws(()=>createPrivateTransactionExecutor({readProvider:provider,wallet,allowedTarget:"0x0000000000000000000000000000000000000002",privateRpcUrl:"https://arb1.arbitrum.io/rpc"}),/direct sequencer/);
});
test("executor requires explicit live and per-session authorization before any RPC call",async()=>{
  const provider={getNetwork:async()=>{throw new Error("must not be called")}};
  const wallet={address:"0x0000000000000000000000000000000000000001",signTransaction:async()=> "0x"};
  const b=new CircuitBreaker({minBalanceWei:0n});
  const ex=createPrivateTransactionExecutor({readProvider:provider,wallet,allowedTarget:"0x0000000000000000000000000000000000000002",circuitBreaker:b});
  const oldLive=process.env.LIVE_TRADING_ENABLED, oldApproval=process.env.AUTOARB_PRIVATE_TX_APPROVED;
  delete process.env.LIVE_TRADING_ENABLED; delete process.env.AUTOARB_PRIVATE_TX_APPROVED;
  try { await assert.rejects(ex.execute({transaction:{to:"0x0000000000000000000000000000000000000002",data:"0x",gasLimit:21000n}}),/explicit.*authorization/i); }
  finally { if(oldLive===undefined) delete process.env.LIVE_TRADING_ENABLED; else process.env.LIVE_TRADING_ENABLED=oldLive; if(oldApproval===undefined) delete process.env.AUTOARB_PRIVATE_TX_APPROVED; else process.env.AUTOARB_PRIVATE_TX_APPROVED=oldApproval; }
});
test("sequencer endpoint constant is Arbitrum One direct sequencer",()=>assert.equal(SEQUENCER_URL,"https://arb1-sequencer.arbitrum.io/rpc"));

test("private executor feeds mined receipts into breaker and halts on third revert",async()=>{
  const { ethers }=await import("ethers");
  const { Wallet }=ethers;
  const wallet=Wallet.createRandom();
  let nonce=0;
  const provider={
    getNetwork:async()=>({chainId:42161n}),
    getBalance:async()=>10n**18n,
    getFeeData:async()=>({maxFeePerGas:1_000_000_000n,maxPriorityFeePerGas:0n}),
    getTransactionCount:async()=>nonce++,
    waitForTransaction:async()=>({status:0,blockNumber:123,gasUsed:21000n})
  };
  const breaker=new CircuitBreaker({minBalanceWei:1n});
  const fetchImpl=async(_url,options)=>{
    const body=JSON.parse(options.body);
    assert.equal(body.method,"eth_sendRawTransaction");
    const hash=ethers.keccak256(body.params[0]);
    return {ok:true,json:async()=>({jsonrpc:"2.0",id:1,result:hash})};
  };
  const executor=createPrivateTransactionExecutor({readProvider:provider,wallet,allowedTarget:"0x0000000000000000000000000000000000000002",circuitBreaker:breaker,fetchImpl});
  const oldLive=process.env.LIVE_TRADING_ENABLED, oldApproval=process.env.AUTOARB_PRIVATE_TX_APPROVED;
  process.env.LIVE_TRADING_ENABLED="true";
  process.env.AUTOARB_PRIVATE_TX_APPROVED="I_AUTHORIZE_THIS_TRANSACTION";
  try {
    const transaction={to:"0x0000000000000000000000000000000000000002",data:"0x1234",gasLimit:100000n};
    assert.equal((await executor.execute({transaction})).status,0);
    assert.equal((await executor.execute({transaction})).status,0);
    assert.equal((await executor.execute({transaction})).status,0);
    assert.equal(breaker.halted,true);
    assert.equal(breaker.reason,"THREE_CONSECUTIVE_TRANSACTION_REVERTS");
    await assert.rejects(executor.execute({transaction}),/CIRCUIT_BREAKER_OPEN/);
  } finally {
    if(oldLive===undefined) delete process.env.LIVE_TRADING_ENABLED; else process.env.LIVE_TRADING_ENABLED=oldLive;
    if(oldApproval===undefined) delete process.env.AUTOARB_PRIVATE_TX_APPROVED; else process.env.AUTOARB_PRIVATE_TX_APPROVED=oldApproval;
  }
});

test("ambiguous private submission opens breaker without public fallback",async()=>{
  const { ethers }=await import("ethers");
  const wallet=ethers.Wallet.createRandom();
  const provider={
    getNetwork:async()=>({chainId:42161n}),getBalance:async()=>10n**18n,
    getFeeData:async()=>({maxFeePerGas:1_000_000_000n}),getTransactionCount:async()=>0
  };
  const breaker=new CircuitBreaker({minBalanceWei:1n});
  let calls=0;
  const executor=createPrivateTransactionExecutor({readProvider:provider,wallet,allowedTarget:"0x0000000000000000000000000000000000000002",circuitBreaker:breaker,fetchImpl:async()=>{calls++;throw new Error("sequencer timeout");}});
  const oldLive=process.env.LIVE_TRADING_ENABLED, oldApproval=process.env.AUTOARB_PRIVATE_TX_APPROVED;
  process.env.LIVE_TRADING_ENABLED="true"; process.env.AUTOARB_PRIVATE_TX_APPROVED="I_AUTHORIZE_THIS_TRANSACTION";
  try {
    await assert.rejects(executor.execute({transaction:{to:"0x0000000000000000000000000000000000000002",data:"0x",gasLimit:21000n}}),/sequencer timeout/);
    assert.equal(calls,1);
    assert.equal(breaker.halted,true);
    assert.equal(breaker.reason,"PRIVATE_SUBMISSION_RESULT_UNKNOWN_OR_REJECTED");
  } finally {
    if(oldLive===undefined) delete process.env.LIVE_TRADING_ENABLED; else process.env.LIVE_TRADING_ENABLED=oldLive;
    if(oldApproval===undefined) delete process.env.AUTOARB_PRIVATE_TX_APPROVED; else process.env.AUTOARB_PRIVATE_TX_APPROVED=oldApproval;
  }
});

test("breaker state persists and reloads after process restart",()=>{
  let saved=null;
  const store={load:()=>saved,save:(state)=>{saved={version:1,...state};}};
  const first=new CircuitBreaker({minBalanceWei:1n,store});
  first.recordReceipt({status:0}); first.recordReceipt({status:0}); first.recordReceipt({status:0});
  const restarted=new CircuitBreaker({minBalanceWei:1n,store});
  assert.equal(restarted.halted,true);
  assert.equal(restarted.reason,"THREE_CONSECUTIVE_TRANSACTION_REVERTS");
  assert.throws(()=>restarted.assertCanExecute(),/CIRCUIT_BREAKER_OPEN/);
});

test("private executor requires an explicit pinned AutoArb contract address",()=>{
  const provider={}; const wallet={address:"0x0000000000000000000000000000000000000001",signTransaction:async()=>"0x"};
  assert.throws(()=>createPrivateTransactionExecutor({readProvider:provider,wallet,allowedTarget:"0x0000000000000000000000000000000000000002",circuitBreaker:new CircuitBreaker({minBalanceWei:0n})}),/pinned AutoArb/);
  const ex=createPrivateTransactionExecutor({readProvider:provider,wallet,allowedTarget:"0x0000000000000000000000000000000000000002",circuitBreaker:new CircuitBreaker({minBalanceWei:0n})});
  assert.equal(ex.allowedTarget,"0x0000000000000000000000000000000000000002");
});

test("executor reserves max gas exposure in addition to the protected balance",async()=>{
  const { ethers }=await import("ethers");
  const wallet=ethers.Wallet.createRandom();
  const provider={
    getNetwork:async()=>({chainId:42161n}),getBalance:async()=>1_000_000n,
    getFeeData:async()=>({maxFeePerGas:10n,maxPriorityFeePerGas:0n}),
    getTransactionCount:async()=>0
  };
  const breaker=new CircuitBreaker({minBalanceWei:100n});
  const executor=createPrivateTransactionExecutor({readProvider:provider,wallet,allowedTarget:"0x0000000000000000000000000000000000000002",circuitBreaker:breaker});
  const oldLive=process.env.LIVE_TRADING_ENABLED, oldApproval=process.env.AUTOARB_PRIVATE_TX_APPROVED;
  process.env.LIVE_TRADING_ENABLED="true"; process.env.AUTOARB_PRIVATE_TX_APPROVED="I_AUTHORIZE_THIS_TRANSACTION";
  try {
    await assert.rejects(executor.execute({transaction:{to:"0x0000000000000000000000000000000000000002",data:"0x",gasLimit:100000n}}),/maximum gas cost plus protected reserve/);
  } finally {
    if(oldLive===undefined) delete process.env.LIVE_TRADING_ENABLED; else process.env.LIVE_TRADING_ENABLED=oldLive;
    if(oldApproval===undefined) delete process.env.AUTOARB_PRIVATE_TX_APPROVED; else process.env.AUTOARB_PRIVATE_TX_APPROVED=oldApproval;
  }
});
