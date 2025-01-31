// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title Interface for Mizuchi Buy, Burn & Fuel
interface IMizuchiBuyBurn {
    function enableBuyBurn(address x28MizuchiLp, uint256 x28MizuchiLpTokenId) external;
    function setProtocolAddresses(address _mizuchiPayoutPool) external;
}
