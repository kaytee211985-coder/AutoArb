// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AutoArb} from "../AutoArb.sol";
import {IVault} from "@balancer-labs/v2-interfaces/contracts/vault/IVault.sol";

contract AutoArbFuzzHarness is AutoArb {
    IVault private immutable vaultOverride;
    constructor(address initialOwner,address vault) AutoArb(initialOwner) { vaultOverride=IVault(vault); }
    function _balancerVault() internal view override returns (IVault) { return vaultOverride; }
}
