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
    address public MIZUCHI_AUCTIONS;

    /// @notice Is the admin function of changing daily allocation percentage renounced.
    bool public allocationChangeRenounced;

    /// @notice Daily auction allocation percentage in basis points applied to MZI balance.
    uint16 allocationBPS = 8_00;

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

    constructor(address owner, address _mizuchi) Ownable(owner) {} 

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    /// @notice Funds the Auction contract with the daily allocation.
    /// @dev Can only be called by Auctions contract.
    function fundAuction() external onlyAuction returns (uint256) {
        uint256 amount = getNextAllocation();
        if (amount == 0) revert NoAllocation();
        IERC20(MIZUCHI).safeTransfer(MIZUCHI_AUCTIONS, amount);
        return amount;
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Sets the Mizuchi Auctions contract address.
    /// @dev Can only be called by owner once.
    function setAuctionsAddress(address _mizuchiAuctions) external onlyOwner {
        if (MIZUCHI_AUCTIONS != address(0) || _mizuchiAuctions == address(0)) revert Prohibited();
        MIZUCHI_AUCTIONS = _mizuchiAuctions;
    }

    /// @notice Sets the percentage value of the MZI tokens daily allocation for Auctions.
    /// @param bps Percentage in basis points, applied to MZI balance of the contract.
    /// @dev Unavailable after renouncing functions.
    function setAllocation(uint16 bps) external onlyOwner {
        if (allocationChangeRenounced) revert Prohibited();
        if (bps < 3_00 || bps > 20_00) revert Prohibited();
        allocationBPS = bps;
    }

    /// @notice Renounces the ability of the contract owner to change daily allocation percentage.
    function renounceAllocationChange() external onlyOwner {
        allocationChangeRenounced = true;
    }

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    /// @notice Returns MZI allocation for next auction.
    function getNextAllocation() public view returns (uint256) {
        IERC20 mzi = IERC20(MIZUCHI);
        uint256 balance = mzi.balanceOf(address(this));
        return balance * allocationBPS / BPS_BASE;
    }

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //
}