// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "./lib/constants.sol";

/// @title Mizuchi's Hoard Contract
contract MizuchiHoard is Ownable2Step {
    using SafeERC20 for IERC20;

    // -------------------------- STATE VARIABLES -------------------------- //

    address public immutable MIZUCHI;
    address public immutable MIZUCHI_AUCTIONS;

    uint256 minimumAmount = 100_000_000 ether;
    uint16 fundingBPS = 8_00;

    // ------------------------------- ERRORS ------------------------------ //

    error NoAllocation();
    error Unauthorized();
    error Prohibited();

    // ------------------------------ MODIFIERS ---------------------------- //

    modifier onlyAuction() {
        if (msg.sender != MIZUCHI_AUCTIONS) revert Unauthorized();
        _;
    }

    // ----------------------------- CONSTRUCTOR --------------------------- //

    constructor(address owner, address _mizuchi, address _mizuchiAuctions) Ownable(owner) {} 

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    function fundAuction() external onlyAuction returns (uint256) {
        IERC20 mzi = IERC20(MIZUCHI);
        uint256 balance = mzi.balanceOf(address(this));
        uint256 amount = balance * fundingBPS / BPS_BASE;
        if (amount < minimumAmount) amount = balance;
        if (amount == 0) revert NoAllocation();
        mzi.safeTransfer(MIZUCHI_AUCTIONS, amount);
        return amount;
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    function setMinAmount(uint256 limit) external onlyOwner {
        minimumAmount = limit;
    }

    function setFundingBPS(uint16 bps) external onlyOwner {
        if (bps > BPS_BASE) revert Prohibited();
        fundingBPS = bps;
    }

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //
}