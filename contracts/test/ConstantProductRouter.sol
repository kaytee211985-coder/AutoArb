// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IFuzzToken {
    function balanceOf(address) external view returns (uint256);
    function transfer(address,uint256) external returns (bool);
    function transferFrom(address,address,uint256) external returns (bool);
}

/// @dev Test-only constant-product pool/router. Reserves are the token balances held here.
contract ConstantProductRouter {
    uint256 public immutable feeBps;
    constructor(uint256 feeBps_) { require(feeBps_ < 10_000, "BAD_FEE"); feeBps=feeBps_; }

    struct ExactInputSingleParams {
        address tokenIn; address tokenOut; uint24 fee; address recipient;
        uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96;
    }

    function exactInputSingle(ExactInputSingleParams calldata p) external returns (uint256 amountOut) {
        require(p.amountIn > 0 && p.recipient != address(0), "BAD_SWAP");
        uint256 reserveIn = IFuzzToken(p.tokenIn).balanceOf(address(this));
        uint256 reserveOut = IFuzzToken(p.tokenOut).balanceOf(address(this));
        require(reserveIn > 0 && reserveOut > 0, "EMPTY_POOL");
        require(IFuzzToken(p.tokenIn).transferFrom(msg.sender,address(this),p.amountIn), "INPUT_TRANSFER");
        uint256 amountInWithFee = p.amountIn * (10_000-feeBps);
        amountOut = amountInWithFee * reserveOut / (reserveIn*10_000 + amountInWithFee);
        require(amountOut >= p.amountOutMinimum, "SLIPPAGE_LIMIT");
        require(amountOut > 0, "DUST_OUTPUT");
        require(IFuzzToken(p.tokenOut).transfer(p.recipient,amountOut), "OUTPUT_TRANSFER");
    }
}
