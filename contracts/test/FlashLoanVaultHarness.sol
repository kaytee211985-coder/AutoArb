// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IFlashLoanRecipient} from "@balancer-labs/v2-interfaces/contracts/vault/IFlashLoanRecipient.sol";
import {IERC20} from "@balancer-labs/v2-interfaces/contracts/solidity-utils/openzeppelin/IERC20.sol";

/// @dev Test-only vault: lends one token, calls back, and verifies principal plus fee repayment.
contract FlashLoanVaultHarness {
    uint256 public fee;
    function setFee(uint256 fee_) external { fee=fee_; }

    function flashLoan(IFlashLoanRecipient recipient,IERC20[] memory tokens,uint256[] memory amounts,bytes memory userData) external {
        require(tokens.length==1 && amounts.length==1, "BAD_LOAN_SHAPE");
        uint256 beforeBalance=tokens[0].balanceOf(address(this));
        require(beforeBalance >= amounts[0], "INSUFFICIENT_VAULT_LIQUIDITY");
        require(tokens[0].transfer(address(recipient),amounts[0]), "LOAN_TRANSFER_FAILED");
        IERC20[] memory callbackTokens=tokens;
        uint256[] memory callbackAmounts=amounts;
        uint256[] memory fees=new uint256[](1);
        fees[0]=fee;
        recipient.receiveFlashLoan(callbackTokens,callbackAmounts,fees,userData);
        require(tokens[0].balanceOf(address(this)) >= beforeBalance+fee, "LOAN_NOT_REPAID");
    }
}
