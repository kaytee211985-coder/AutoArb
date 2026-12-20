// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IMockERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}

contract MockMintableToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 amount) external { balanceOf[to] += amount; }
    function approve(address spender, uint256 amount) external returns (bool) { allowance[msg.sender][spender] = amount; return true; }
    function transfer(address to, uint256 amount) external returns (bool) { require(balanceOf[msg.sender] >= amount, "BALANCE"); balanceOf[msg.sender] -= amount; balanceOf[to] += amount; return true; }
    function transferFrom(address from, address to, uint256 amount) external returns (bool) { require(balanceOf[from] >= amount, "BALANCE"); require(allowance[from][msg.sender] >= amount, "ALLOWANCE"); allowance[from][msg.sender] -= amount; balanceOf[from] -= amount; balanceOf[to] += amount; return true; }
}

contract MockSwapRouter {
    struct ExactInputSingleParams {
        address tokenIn; address tokenOut; uint24 fee; address recipient;
        uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96;
    }
    bool public immutable mintOutput;
    uint256 public immutable bonus;
    constructor(bool mintOutput_, uint256 bonus_) { mintOutput = mintOutput_; bonus = bonus_; }
    function exactInputSingle(ExactInputSingleParams calldata p) external returns (uint256 amountOut) {
        require(IMockERC20(p.tokenIn).transferFrom(msg.sender, address(this), p.amountIn), "INPUT_TRANSFER");
        if (mintOutput) {
            MockMintableToken(p.tokenOut).mint(p.recipient, p.amountIn * 1000);
            amountOut = p.amountIn * 1000;
        } else {
            amountOut = p.amountIn / 1000 + bonus;
            require(amountOut >= p.amountOutMinimum, "MOCK_MIN_OUT");
            require(IMockERC20(p.tokenOut).transfer(p.recipient, amountOut), "OUTPUT_TRANSFER");
        }
    }
}
