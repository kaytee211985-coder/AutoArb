// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IMockERC20 {
    function balanceOf(address account) external view returns (uint256);
}

contract MockMintableToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 amount) external { balanceOf[to] += amount; }
    function approve(address spender, uint256 amount) external returns (bool) { allowance[msg.sender][spender] = amount; return true; }
    function transfer(address to, uint256 amount) external returns (bool) { require(balanceOf[msg.sender] >= amount, "BALANCE"); balanceOf[msg.sender] -= amount; balanceOf[to] += amount; return true; }
    function transferFrom(address from, address to, uint256 amount) external returns (bool) { require(balanceOf[from] >= amount, "BALANCE"); require(allowance[from][msg.sender] >= amount, "ALLOWANCE"); allowance[from][msg.sender] -= amount; balanceOf[from] -= amount; balanceOf[to] += amount; return true; }
}

contract MockNoReturnToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    function mint(address to, uint256 amount) external { balanceOf[to] += amount; }
    function approve(address spender, uint256 amount) external { allowance[msg.sender][spender] = amount; }
    function transfer(address to, uint256 amount) external { require(balanceOf[msg.sender] >= amount, "BALANCE"); balanceOf[msg.sender] -= amount; balanceOf[to] += amount; }
    function transferFrom(address from, address to, uint256 amount) external { require(balanceOf[from] >= amount, "BALANCE"); require(allowance[from][msg.sender] >= amount, "ALLOWANCE"); allowance[from][msg.sender] -= amount; balanceOf[from] -= amount; balanceOf[to] += amount; }
}

contract MockFeeOnTransferToken {
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    uint256 public immutable feeBps;
    constructor(uint256 feeBps_) { feeBps = feeBps_; }
    function mint(address to, uint256 amount) external { balanceOf[to] += amount; }
    function approve(address spender, uint256 amount) external returns (bool) { allowance[msg.sender][spender] = amount; return true; }
    function transfer(address to, uint256 amount) external returns (bool) { _move(msg.sender, to, amount); return true; }
    function transferFrom(address from, address to, uint256 amount) external returns (bool) { require(allowance[from][msg.sender] >= amount, "ALLOWANCE"); allowance[from][msg.sender] -= amount; _move(from, to, amount); return true; }
    function _move(address from, address to, uint256 amount) internal { require(balanceOf[from] >= amount, "BALANCE"); uint256 fee = amount * feeBps / 10000; balanceOf[from] -= amount; balanceOf[to] += amount - fee; }
}

contract MockSwapRouter {
    struct ExactInputSingleParams {
        address tokenIn; address tokenOut; uint24 fee; address recipient;
        uint256 amountIn; uint256 amountOutMinimum; uint160 sqrtPriceLimitX96;
    }
    bool public immutable mintOutput;
    uint256 public immutable bonus;
    address public reentryTarget;
    bytes public reentryData;
    bool public lastReentryAttempted;
    bool public lastReentrySucceeded;
    bool public forceZeroOutput;
    constructor(bool mintOutput_, uint256 bonus_) { mintOutput = mintOutput_; bonus = bonus_; }
    function setForceZeroOutput(bool value) external { forceZeroOutput = value; }
    function configureReentry(address target, bytes calldata data) external { reentryTarget = target; reentryData = data; }
    function callTarget(address target, bytes calldata data) external returns (bytes memory result) { (bool ok, bytes memory returned) = target.call(data); require(ok, "OWNER_CALL_FAILED"); return returned; }
    function exactInputSingle(ExactInputSingleParams calldata p) external returns (uint256 amountOut) {
        if (reentryTarget != address(0) && !lastReentryAttempted) {
            lastReentryAttempted = true;
            (lastReentrySucceeded,) = reentryTarget.call(reentryData);
        }
        uint256 beforeIn = IMockERC20(p.tokenIn).balanceOf(address(this));
        _safeTransferFrom(p.tokenIn, msg.sender, address(this), p.amountIn);
        uint256 received = IMockERC20(p.tokenIn).balanceOf(address(this)) - beforeIn;
        if (mintOutput) {
            uint256 minted = forceZeroOutput ? 0 : p.amountIn * 1000;
            (bool ok, bytes memory data) = p.tokenOut.call(abi.encodeWithSignature("mint(address,uint256)", p.recipient, minted));
            require(ok && (data.length == 0 || abi.decode(data, (bool))), "MINT_FAILED");
            amountOut = minted;
        } else {
            amountOut = received / 1000 + bonus;
            require(amountOut >= p.amountOutMinimum, "MOCK_MIN_OUT");
            _safeTransfer(p.tokenOut, p.recipient, amountOut);
        }
    }
    function _safeTransferFrom(address token, address from, address to, uint256 amount) private {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSignature("transferFrom(address,address,uint256)", from, to, amount));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "INPUT_TRANSFER");
    }
    function _safeTransfer(address token, address to, uint256 amount) private {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSignature("transfer(address,uint256)", to, amount));
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "OUTPUT_TRANSFER");
    }
}
