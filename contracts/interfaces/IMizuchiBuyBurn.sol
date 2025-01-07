// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title Interface for Mizuchi Buy, Burn & Fuel
interface IMizuchiBuyBurn {
    function deployLP(uint256 initialLiquidityAmount, uint256 mziMinAmount, uint256 x28MinAmount, uint256 deadline) external returns (address);
    function setProtocolAddresses(address _mizuchiPayoutPool) external;
}
