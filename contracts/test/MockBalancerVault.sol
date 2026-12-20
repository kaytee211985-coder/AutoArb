// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IFlashLoanRecipient} from "@balancer-labs/v2-interfaces/contracts/vault/IFlashLoanRecipient.sol";
import {IERC20} from "@balancer-labs/v2-interfaces/contracts/solidity-utils/openzeppelin/IERC20.sol";

/// @dev Test-only mock that calls the executor callback with deliberately malformed loan tuples.
contract MockBalancerVault {
    enum Mode { Normal, EmptyTokenArray, WrongToken, WrongAmount, EmptyFeeArray }
    Mode public mode;
    address public wrongToken;

    function configure(Mode mode_, address wrongToken_) external {
        mode = mode_;
        wrongToken = wrongToken_;
    }

    function flashLoan(
        IFlashLoanRecipient recipient,
        IERC20[] memory tokens,
        uint256[] memory amounts,
        bytes memory userData
    ) external {
        IERC20[] memory callbackTokens = tokens;
        uint256[] memory callbackAmounts = amounts;
        uint256[] memory callbackFees = new uint256[](1);
        callbackFees[0] = 0;

        if (mode == Mode.EmptyTokenArray) {
            callbackTokens = new IERC20[](0);
        } else if (mode == Mode.WrongToken) {
            callbackTokens = new IERC20[](1);
            callbackTokens[0] = IERC20(wrongToken);
        } else if (mode == Mode.WrongAmount) {
            callbackAmounts = new uint256[](1);
            callbackAmounts[0] = amounts[0] + 1;
        } else if (mode == Mode.EmptyFeeArray) {
            callbackFees = new uint256[](0);
        }

        recipient.receiveFlashLoan(callbackTokens, callbackAmounts, callbackFees, userData);
    }
}
