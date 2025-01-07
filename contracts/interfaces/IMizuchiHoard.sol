// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title Interface for Mizuchi's Hoard
interface IMizuchiHoard {
    function fundAuction() external returns (uint256);
    function setProtocolAddresses(address _mizuchiAuctions) external;
}
