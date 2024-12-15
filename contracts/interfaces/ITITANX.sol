// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.10;

import "@openzeppelin/contracts/interfaces/IERC20.sol";

interface ITITANX is IERC20 {
    function userBurnTokens(uint256 amount) external;
}
