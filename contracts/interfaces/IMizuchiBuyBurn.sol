// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title Interface for Mizuchi Buy, Burn & Recycle
interface IMizuchiBuyBurn {
    function createPool(uint256 initialLiquidityAmount) external;
}
