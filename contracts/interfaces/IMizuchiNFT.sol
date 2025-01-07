// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title Interface for Mizuchi NFT contract.
interface IMizuchiNFT {
    function setMizuchiX28Lp(address lpAddress) external;
    function setProtocolAddresses(address _mizuchiPayoutPool) external;
    function updateCycle() external returns (uint32 cycle, uint256 multiplierPool);
    function getPackedTokenData(uint256 tokenId, address account) external view returns (uint256 tokenData, uint16 currentCycle_);
    function batchGetPackedTokenData(uint256[] memory tokenIds, address account)
        external
        view
        returns (uint256[] memory data, uint16 currentCycle_);
}
