// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "./interfaces/IMizuchiNFT.sol";
import "./lib/constants.sol";

/// @title Mizuchi Payout Pool Contract
contract MizuchiPayoutPool is Ownable2Step {
    using SafeERC20 for IERC20;

    // -------------------------- STATE VARIABLES -------------------------- //

    address public immutable MIZUCHI;
    address public immutable MIZUCHI_NFT;

    /// @notice Timestamp of the last cycle update in seconds.
    uint256 public lastCycleTs;
    /// @notice The total amount of rewards paid out to holders.
    uint256 public totalRewadsPaid;
    /// @notice The total amount of rewards accumulated.
    uint256 public totalRewardPool;
    /// @notice The minimum pool size required to trigger a new cycle.
    uint256 public minCyclePool = 200_000_000 ether;

    /// @notice Basis point incentive fee paid out for updating the cycle.
    uint16 public incentiveFeeBPS = 30;

    /// @notice Number of tokens per paid 1 multiplier in a specific cycle.
    mapping(uint256 cycleId => uint256) public tokensPerMultiplier;
    /// @notice A mapping of token IDs to the cycle ID of the last claim for each token.
    mapping(uint256 tokenId => uint32) public lastClaimed;
    /// @notice A mapping of user addresses to the total amount of MZI tokens claimed by each user.
    mapping(address user => uint256) public totalClaimed;

    // ------------------------------- EVENTS ------------------------------ //

    event CycleUpdated();

    // ------------------------------- ERRORS ------------------------------ //

    error ZeroAddress();
    error ZeroInput();
    error InsufficientBalance();
    error Cooldown();
    error NoCyclesAvailable();
    error Prohibited();

    // ----------------------------- CONSTRUCTOR --------------------------- //

    constructor(address _owner, address _mizuchi, address _nft) Ownable(_owner) {
        if (_mizuchi == address(0)) revert ZeroAddress();
        if (_nft == address(0)) revert ZeroAddress();

        MIZUCHI = _mizuchi;
        MIZUCHI_NFT = _nft;
        lastCycleTs = MINT_START;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    /// @notice Updates the cycle and distributes rewards accumulated.
    function updateCycle() external {
        if (getNextCycleTime() > block.timestamp) revert Cooldown();
        lastCycleTs = block.timestamp;
        (uint32 cycle, uint256 totalMultipliers) = IMizuchiNFT(MIZUCHI_NFT).updateCycle();
        uint256 rewardPool = getRewardPool();
        if (rewardPool < minCyclePool) revert InsufficientBalance();

        uint256 incentive = _calculateBPS(rewardPool, incentiveFeeBPS);
        uint256 perMultiplier = (rewardPool - incentive) / totalMultipliers;
        tokensPerMultiplier[cycle] = tokensPerMultiplier[cycle - 1] + perMultiplier;
        totalRewardPool += perMultiplier * totalMultipliers;

        IERC20(MIZUCHI).safeTransfer(msg.sender, incentive);
        emit CycleUpdated();
    }

    /// @notice Claims the accumulated rewards for a single NFT.
    /// @param tokenId Token ID for which rewards are being claimed.
    function claimRewards(uint256 tokenId) external {
        (uint256 tokenData, uint32 currentCycle) = IMizuchiNFT(MIZUCHI_NFT).getPackedTokenData(tokenId, msg.sender);
        uint32 nftLastClaimed = lastClaimed[tokenId];
        uint32 nftBurnCycle = _getNftBurnCycle(tokenData);
        uint32 startCycle = nftLastClaimed == 0 ? _getNftMintCycle(tokenData) : nftLastClaimed;
        uint32 endCycle = nftBurnCycle == 0 ? currentCycle : nftBurnCycle;
        uint16 nftMultiplier = _getNftMultiplier(tokenData);
        uint256 payout = _calculatePayout(startCycle, endCycle, nftMultiplier);
        lastClaimed[tokenId] = endCycle;
        totalRewadsPaid += payout;
        totalClaimed[msg.sender] += payout;
        IERC20(MIZUCHI).safeTransfer(msg.sender, payout);
    }

    /// @notice Claims the accumulated rewards for a batch of NFT tokens.
    /// @param tokenIds An array of token IDs for which rewards are being claimed.
    function batchClaimRewards(uint256[] calldata tokenIds) external {
        uint256 amount = tokenIds.length;
        if (amount == 0) revert ZeroInput();
        (uint256[] memory nftData, uint32 currentCycle) =
            IMizuchiNFT(MIZUCHI_NFT).batchGetPackedTokenData(tokenIds, msg.sender);
        uint256 totalPayout;
        for (uint256 i = 0; i < amount; i++) {
            uint256 tokenId = tokenIds[i];
            uint256 tokenData = nftData[i];
            uint32 nftLastClaimed = lastClaimed[tokenId];
            uint32 nftBurnCycle = _getNftBurnCycle(tokenData);
            uint32 startCycle = nftLastClaimed == 0 ? _getNftMintCycle(tokenData) : nftLastClaimed;
            uint32 endCycle = nftBurnCycle == 0 ? currentCycle : nftBurnCycle;
            uint16 nftMultiplier = _getNftMultiplier(tokenData);
            totalPayout += _calculatePayout(startCycle, endCycle, nftMultiplier);
            lastClaimed[tokenId] = endCycle;
        }
        totalRewadsPaid += totalPayout;
        totalClaimed[msg.sender] += totalPayout;
        IERC20(MIZUCHI).safeTransfer(msg.sender, totalPayout);
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Sets a new distribution incentive fee basis points.
    /// @param bps Incentive fee in basis points (1% = 100 bps).
    function setIncentiveFee(uint16 bps) external onlyOwner {
        if (bps == 0 || bps > 1000) revert Prohibited();
        incentiveFeeBPS = bps;
    }

    /// @notice Sets the minimum pool size required to trigger a new cycle.
    /// @param limit The new minimum pool size in WEI.
    function setMinCyclePool(uint256 limit) external onlyOwner {
        minCyclePool = limit;
    }

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    /// @notice Returns the date a new cycle will be available.
    function getNextCycleTime() public view returns (uint256) {
        return lastCycleTs + REWARD_CYCLE_LENGTH;
    }

    /// @notice Returns total X28 available for next cycle creation.
    function getRewardPool() public view returns (uint256) {
        return IERC20(MIZUCHI).balanceOf(address(this)) + totalRewadsPaid - totalRewardPool;
    }

    /// @notice Returns the availability and total claimable tokens for a batch of NFT token IDs.
    /// @param tokenIds An array of token IDs to query.
    /// @param account The address of the tokens owner.
    /// @return availability A boolean array indicating whether each token is eligible for claims.
    /// @return totalPayout The total amount of X28 tokens the account can claim for the eligible provided tokens.
    function getRewards(uint256[] calldata tokenIds, address account)
        external
        view
        returns (bool[] memory availability, uint256 totalPayout)
    {
        if (tokenIds.length == 0) revert ZeroInput();
        availability = new bool[](tokenIds.length);
        (uint256[] memory nftData, uint32 currentCycle) = IMizuchiNFT(MIZUCHI_NFT).batchGetPackedTokenData(tokenIds, account);
        for (uint256 i = 0; i < tokenIds.length; i++) {
            uint256 tokenId = tokenIds[i];
            uint256 tokenData = nftData[i];
            uint32 nftLastClaimed = lastClaimed[tokenId];
            uint32 nftBurnCycle = _getNftBurnCycle(tokenData);
            uint32 startCycle = nftLastClaimed == 0 ? _getNftMintCycle(tokenData) : nftLastClaimed;
            uint32 endCycle = nftBurnCycle == 0 ? currentCycle : nftBurnCycle;
            uint16 nftMultiplier = _getNftMultiplier(tokenData);
            bool available = startCycle < endCycle;
            availability[i] = available;
            if (available) {
                totalPayout += _calculatePayout(startCycle, endCycle, nftMultiplier);
            }
        }
    }

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //

    function _calculatePayout(uint32 startCycle, uint32 endCycle, uint16 nftMultiplier)
        internal
        view
        returns (uint256)
    {
        if (startCycle == endCycle) revert NoCyclesAvailable();
        uint256 totalPerMultiplier = tokensPerMultiplier[endCycle - 1] - tokensPerMultiplier[startCycle - 1];
        return totalPerMultiplier * nftMultiplier;
    }

    function _calculateBPS(uint256 amount, uint16 bps) internal pure returns (uint256) {
        return amount * bps / BPS_BASE;
    }

    function _getNftMultiplier(uint256 packedData) internal pure returns (uint16) {
        return uint16((packedData >> BITPOS_MULTIPLIER) & BITMASK_MULTIPLIER);
    }

    function _getNftMintCycle(uint256 packedData) internal pure returns (uint16) {
        return uint16((packedData >> BITPOS_MINT_CYCLE) & BITMASK_MINT_CYCLE);
    }

    function _getNftBurnCycle(uint256 packedData) internal pure returns (uint16) {
        return uint16((packedData >> BITPOS_BURN_CYCLE) & BITMASK_BURN_CYCLE);
    }
}
