// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IVault} from "@balancer-labs/v2-interfaces/contracts/vault/IVault.sol";
import {IFlashLoanRecipient} from "@balancer-labs/v2-interfaces/contracts/vault/IFlashLoanRecipient.sol";
import {IERC20} from "@balancer-labs/v2-interfaces/contracts/solidity-utils/openzeppelin/IERC20.sol";

interface IUniswapV3Router02 {
    // SwapRouter02 exactInputSingle tuple has no deadline field; enforce deadline in executor before calling.
    struct ExactInputSingleParams { address tokenIn; address tokenOut; uint24 fee; address recipient; uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96; }
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256);
}
interface IAlgebraRouter {
    struct ExactInputSingleParams { address tokenIn; address tokenOut; address recipient; uint256 deadline; uint256 amountIn; uint256 amountOutMinimum; uint160 limitSqrtPrice; }
    function exactInputSingle(ExactInputSingleParams calldata params) external payable returns (uint256);
}

/// @notice Owner-operated two-leg Balancer V2 flash-loan arbitrage executor.
/// @dev Trades revert unless principal, actual Balancer fee and minProfit are repaid.
contract AutoArb is IFlashLoanRecipient {
    IVault public constant BALANCER_VAULT = IVault(0xBA12222222228d8Ba445958a75a0704d566BF2C8);
    address public owner;
    bool public paused;
    bool private inFlight;
    bytes32 private activeTradeHash;
    address private expectedLoanToken;
    uint256 private expectedLoanAmount;
    bool private callbackConsumed;
    mapping(address => bool) public approvedRouter;
    mapping(address => uint256) public maxLoanAmount;

    struct Trade {
        address tokenIn; address tokenOut; address routerBuy; address routerSell;
        uint24 buyFee; uint24 sellFee; bool buyOnAlgebra; bool sellOnAlgebra;
        uint256 amount; uint256 minProfit; uint256 deadline; uint256 minBuyAmountOut; uint256 minSellAmountOut; uint256 balanceBefore;
    }

    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event RouterApproval(address indexed router, bool approved);
    event MaxLoanAmountChanged(address indexed token, uint256 amount);
    event PauseChanged(bool paused);
    event ArbitrageExecuted(address indexed token, uint256 amount, uint256 fee, uint256 profit);

    modifier onlyOwner() { require(msg.sender == owner, "NOT_OWNER"); require(!inFlight, "TRADE_IN_PROGRESS"); _; }
    modifier nonReentrant() { require(!inFlight, "REENTRANT"); inFlight = true; _; inFlight = false; }

    constructor(address initialOwner) {
        require(initialOwner != address(0), "ZERO_OWNER");
        owner = initialOwner;
        emit OwnershipTransferred(address(0), initialOwner);
    }

    function setRouterApproval(address router, bool approved) external onlyOwner {
        require(router != address(0), "ZERO_ROUTER");
        approvedRouter[router] = approved;
        emit RouterApproval(router, approved);
    }
    function setPaused(bool value) external onlyOwner { paused = value; emit PauseChanged(value); }
    function setMaxLoanAmount(address token, uint256 amount) external onlyOwner {
        require(token != address(0), "ZERO_TOKEN");
        maxLoanAmount[token] = amount;
        emit MaxLoanAmountChanged(token, amount);
    }
    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "ZERO_OWNER");
        emit OwnershipTransferred(owner, newOwner); owner = newOwner;
    }

    function _balancerVault() internal view virtual returns (IVault) { return BALANCER_VAULT; }

    function executeTrade(Trade calldata trade) external onlyOwner nonReentrant {
        require(!paused, "PAUSED");
        require(trade.tokenIn != address(0) && trade.tokenOut != address(0) && trade.tokenIn != trade.tokenOut, "BAD_TOKENS");
        require(trade.routerBuy != trade.routerSell, "SAME_ROUTER");
        require(approvedRouter[trade.routerBuy] && approvedRouter[trade.routerSell], "ROUTER_NOT_APPROVED");
        require(trade.amount > 0 && trade.minProfit > 0, "ZERO_AMOUNT_OR_PROFIT");
        require(trade.minBuyAmountOut > 0 && trade.minSellAmountOut > 0, "ZERO_MIN_OUTPUT");
        require(maxLoanAmount[trade.tokenIn] > 0 && trade.amount <= maxLoanAmount[trade.tokenIn], "LOAN_LIMIT");
        require(trade.deadline >= block.timestamp && trade.deadline <= block.timestamp + 120, "BAD_DEADLINE");

        Trade memory request = trade;
        request.balanceBefore = IERC20(trade.tokenIn).balanceOf(address(this));
        IERC20[] memory tokens = new IERC20[](1);
        tokens[0] = IERC20(trade.tokenIn);
        uint256[] memory amounts = new uint256[](1);
        amounts[0] = trade.amount;
        bytes memory callbackData = abi.encode(request);
        activeTradeHash = keccak256(callbackData);
        expectedLoanToken = trade.tokenIn;
        expectedLoanAmount = trade.amount;
        callbackConsumed = false;
        _balancerVault().flashLoan(this, tokens, amounts, callbackData);
        require(callbackConsumed, "CALLBACK_NOT_CONSUMED");
        activeTradeHash = bytes32(0);
        expectedLoanToken = address(0);
        expectedLoanAmount = 0;
        callbackConsumed = false;
    }

    function receiveFlashLoan(IERC20[] memory tokens, uint256[] memory amounts, uint256[] memory feeAmounts, bytes memory userData) external override {
        require(msg.sender == address(_balancerVault()), "NOT_BALANCER");
        require(inFlight && !callbackConsumed && tokens.length == 1 && amounts.length == 1 && feeAmounts.length == 1, "BAD_CALLBACK");
        require(activeTradeHash != bytes32(0) && keccak256(userData) == activeTradeHash, "UNEXPECTED_CALLBACK");
        Trade memory trade = abi.decode(userData, (Trade));
        require(address(tokens[0]) == expectedLoanToken && amounts[0] == expectedLoanAmount, "LOAN_MISMATCH");
        require(address(tokens[0]) == trade.tokenIn && amounts[0] == trade.amount, "TRADE_MISMATCH");
        callbackConsumed = true;
        require(block.timestamp <= trade.deadline, "EXPIRED");

        uint256 intermediate = _swapBuy(trade);
        require(intermediate > 0, "NO_INTERMEDIATE_OUTPUT");
        _swapSell(trade, intermediate);

        uint256 repayment = amounts[0] + feeAmounts[0];
        uint256 requiredBalance = trade.balanceBefore + repayment + trade.minProfit;
        require(IERC20(trade.tokenIn).balanceOf(address(this)) >= requiredBalance, "MIN_PROFIT_NOT_MET");
        _safeTransfer(trade.tokenIn, address(_balancerVault()), repayment);
        uint256 profit = IERC20(trade.tokenIn).balanceOf(address(this)) - trade.balanceBefore;
        if (profit > 0) _safeTransfer(trade.tokenIn, owner, profit);
        emit ArbitrageExecuted(trade.tokenIn, amounts[0], feeAmounts[0], profit);
    }

    function _swapBuy(Trade memory t) internal returns (uint256 amountOut) {
        uint256 balanceBefore = IERC20(t.tokenOut).balanceOf(address(this));
        _safeApprove(t.tokenIn, t.routerBuy, t.amount);
        if (t.buyOnAlgebra) {
            IAlgebraRouter(t.routerBuy).exactInputSingle(IAlgebraRouter.ExactInputSingleParams(t.tokenIn,t.tokenOut,address(this),t.deadline,t.amount,t.minBuyAmountOut,0));
        } else {
            IUniswapV3Router02(t.routerBuy).exactInputSingle(IUniswapV3Router02.ExactInputSingleParams(t.tokenIn,t.tokenOut,t.buyFee,address(this),t.amount,t.minBuyAmountOut,0));
        }
        amountOut = IERC20(t.tokenOut).balanceOf(address(this)) - balanceBefore;
        require(amountOut >= t.minBuyAmountOut, "BUY_MIN_OUT_NOT_MET");
    }
    function _swapSell(Trade memory t, uint256 amountIn) internal {
        _safeApprove(t.tokenOut, t.routerSell, amountIn);
        if (t.sellOnAlgebra) {
            IAlgebraRouter(t.routerSell).exactInputSingle(IAlgebraRouter.ExactInputSingleParams(t.tokenOut,t.tokenIn,address(this),t.deadline,amountIn,t.minSellAmountOut,0));
        } else {
            IUniswapV3Router02(t.routerSell).exactInputSingle(IUniswapV3Router02.ExactInputSingleParams(t.tokenOut,t.tokenIn,t.sellFee,address(this),amountIn,t.minSellAmountOut,0));
        }
    }

    function rescueToken(address token, uint256 amount) external onlyOwner {
        require(!inFlight, "TRADE_IN_PROGRESS"); _safeTransfer(token, owner, amount);
    }
    function _safeApprove(address token, address spender, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IERC20.approve.selector, spender, 0));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "APPROVE_RESET_FAILED");
        (ok, data) = token.call(abi.encodeWithSelector(IERC20.approve.selector, spender, amount));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "APPROVE_FAILED");
    }
    function _safeTransfer(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(IERC20.transfer.selector, to, amount));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "TRANSFER_FAILED");
    }
}
