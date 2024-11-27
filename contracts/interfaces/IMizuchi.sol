// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/interfaces/IERC20.sol";

/// @title Interface for Mizuchi token
interface IMizuchi is IERC20 {
    function handleMint(uint256 amount) external;
}
