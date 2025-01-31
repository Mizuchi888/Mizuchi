// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title Interface for Mizuchi LP Injector Contract
interface IMizuchiInjector {
    function enableInjector(address x28MizuchiLp, address titanXMizuchiLp, uint256 titanXMizuchiLpTokenId) external;
}
