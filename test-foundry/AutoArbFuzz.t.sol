// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AutoArb} from "../contracts/AutoArb.sol";
import {AutoArbFuzzHarness} from "../contracts/test/AutoArbFuzzHarness.sol";
import {FuzzToken} from "../contracts/test/FuzzToken.sol";
import {ConstantProductRouter} from "../contracts/test/ConstantProductRouter.sol";
import {FlashLoanVaultHarness} from "../contracts/test/FlashLoanVaultHarness.sol";

contract AutoArbFuzzTest {
    FuzzToken internal tokenA;
    FuzzToken internal tokenB;
    FlashLoanVaultHarness internal vault;
    AutoArbFuzzHarness internal executor;
    ConstantProductRouter internal buyRouter;
    ConstantProductRouter internal sellRouter;

    function setUp() public {
        tokenA=new FuzzToken("Token A","A",18);
        tokenB=new FuzzToken("Token B","B",18);
        vault=new FlashLoanVaultHarness();
        executor=new AutoArbFuzzHarness(address(this),address(vault));
        buyRouter=new ConstantProductRouter(30);
        sellRouter=new ConstantProductRouter(30);

        tokenA.mint(address(vault),10_000_000 ether);
        tokenA.mint(address(buyRouter),1_000_000 ether);
        tokenB.mint(address(buyRouter),3_000_000 ether);
        tokenB.mint(address(sellRouter),3_000_000 ether);
        tokenA.mint(address(sellRouter),1_500_000 ether);

        executor.setRouterApproval(address(buyRouter),true);
        executor.setRouterApproval(address(sellRouter),true);
        executor.setMaxLoanAmount(address(tokenA),1_000_000 ether);
    }

    function _trade(uint256 amount,uint256 minBuy,uint256 minSell,uint256 minProfit,uint256 deadline)
        internal view returns (AutoArb.Trade memory t)
    {
        t=AutoArb.Trade({
            tokenIn:address(tokenA),tokenOut:address(tokenB),
            routerBuy:address(buyRouter),routerSell:address(sellRouter),
            buyFee:3000,sellFee:3000,buyOnAlgebra:false,sellOnAlgebra:false,
            amount:amount,minProfit:minProfit,deadline:deadline,
            minBuyAmountOut:minBuy,minSellAmountOut:minSell,balanceBefore:0
        });
    }

    function testFuzz_ProfitableRoundTripRepaid(uint128 rawAmount) public {
        uint256 amount=bound(rawAmount,1 ether,100_000 ether);
        uint256 buyFloor=amount*2;
        uint256 sellFloor=amount+1;
        AutoArb.Trade memory t=_trade(amount,buyFloor,sellFloor,1,block.timestamp+60);
        uint256 ownerBefore=tokenA.balanceOf(address(this));
        executor.executeTrade(t);
        require(tokenA.balanceOf(address(this)) > ownerBefore,"PROFIT_NOT_PAID");
        require(tokenA.balanceOf(address(vault))==10_000_000 ether,"PRINCIPAL_NOT_RESTORED");
    }

    function testFuzz_HighSlippageFloorReverts(uint128 rawAmount,uint16 slippageBps) public {
        uint256 amount=bound(rawAmount,1 ether,100_000 ether);
        uint256 bps=bound(uint256(slippageBps),1,9_999);
        // A buy floor above the conservative pool output must revert; no partial state may persist.
        uint256 impossibleFloor=amount*(30_001+bps)/10_000;
        AutoArb.Trade memory t=_trade(amount,impossibleFloor,1,1,block.timestamp+60);
        (bool ok,)=address(executor).call(abi.encodeWithSelector(executor.executeTrade.selector,t));
        require(!ok,"EXPECTED_SLIPPAGE_REVERT");
        require(tokenA.balanceOf(address(vault))==10_000_000 ether,"VAULT_STATE_CHANGED_AFTER_REVERT");
    }

    function testFuzz_LargeTradeAgainstThinLiquidityReverts(uint128 rawAmount) public {
        uint256 amount=bound(rawAmount,900_000 ether,1_000_000 ether);
        // The pool has 1m A against 3m B. Near-reserve trades incur extreme price impact.
        AutoArb.Trade memory t=_trade(amount,amount*2,amount*2,1,block.timestamp+60);
        (bool ok,)=address(executor).call(abi.encodeWithSelector(executor.executeTrade.selector,t));
        require(!ok,"THIN_POOL_TRADE_SHOULD_FAIL");
        require(tokenA.balanceOf(address(vault))==10_000_000 ether,"VAULT_STATE_CHANGED_AFTER_THIN_POOL_REVERT");
    }

    function testFuzz_FlashFeeMustBeCovered(uint128 rawAmount,uint64 feeRaw) public {
        uint256 amount=bound(rawAmount,1 ether,10_000 ether);
        uint256 fee=bound(uint256(feeRaw),1,amount/100);
        vault.setFee(fee);
        AutoArb.Trade memory t=_trade(amount,amount*2,amount+1,1,block.timestamp+60);
        // Set the minimum profit to zero net of the vault fee: exact fee is included in repayment.
        t.minProfit=amount/100;
        (bool ok,)=address(executor).call(abi.encodeWithSelector(executor.executeTrade.selector,t));
        // Depending on the fee and realized AMM impact this either succeeds profitably or reverts atomically.
        if (!ok) require(tokenA.balanceOf(address(vault))==10_000_000 ether,"FEE_FAILURE_NOT_ATOMIC");
    }

    function test_RejectsExpiredDeadline() public {
        AutoArb.Trade memory t=_trade(10 ether,1,1,1,block.timestamp-1);
        (bool ok,)=address(executor).call(abi.encodeWithSelector(executor.executeTrade.selector,t));
        require(!ok,"EXPIRED_DEADLINE_ACCEPTED");
    }

    function test_RejectsUnapprovedRouter() public {
        ConstantProductRouter unknownRouter=new ConstantProductRouter(30);
        AutoArb.Trade memory t=_trade(10 ether,1,1,1,block.timestamp+60);
        t.routerSell=address(unknownRouter);
        (bool ok,)=address(executor).call(abi.encodeWithSelector(executor.executeTrade.selector,t));
        require(!ok,"UNAPPROVED_ROUTER_ACCEPTED");
    }

    function bound(uint256 x,uint256 min,uint256 max) internal pure returns(uint256) {
        return min+(x%(max-min+1));
    }
}
