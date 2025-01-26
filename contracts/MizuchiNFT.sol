// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/interfaces/IERC165.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/Strings.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";
import "@uniswap/v3-core/contracts/interfaces/IUniswapV3Factory.sol";
import "@uniswap/v3-periphery/contracts/interfaces/ISwapRouter.sol";
import "erc721a/contracts/ERC721A.sol";
import "./interfaces/IERC20Burnable.sol";
import "./interfaces/IMizuchi.sol";
import "./interfaces/IWETH9.sol";
import "./interfaces/IX28.sol";
import "./lib/OracleLibrary.sol";
import "./lib/TickMath.sol";
import "./lib/constants.sol";

/// @title Mizuchi NFT Contract
contract MizuchiNFT is ERC721A, Ownable2Step, ReentrancyGuard, ERC721Holder, IERC165 {
    using SafeERC20 for IERC20;
    using Strings for uint8;

    // -------------------------- STATE VARIABLES -------------------------- //

    address public immutable MIZUCHI;
    address public immutable MIZUCHI_BUY_BURN;
    address public immutable MIZUCHI_HOARD;
    address public MIZUCHI_PAYOUT_POOL;
    address public MIZUCHI_X28_LP;

    string public contractURI;
    string public baseURI;

    /// @notice Is function to change Serpent's Due logic renounced.
    bool public isSerpentRenounced;
    /// @notice Current behavior of Serpent's Due: 0 - sent to Mizuchi's Hoard, 1 - sent to Payout Pool, 2 - burned.
    uint8 public serpentDueStatus;

    /// @notice Current NFT cycle.
    /// @dev Used in distribution of rewards in Mizuchi Vault contract.
    uint16 public currentCycle = 1;

    /// @notice Total multipliers of all existing tokens.
    /// @dev Used in cycle reward calculation of the Mizuchi Vault contract.
    uint256 public totalMultipliers;

    /// @notice Time used for TWAP calculation.
    uint32 public secondsAgo = 5 * 60;
    /// @notice Allowed deviation of the maxAmountIn from historical price.
    uint32 public ethTitanXDeviation = 1000;
    /// @notice Allowed deviation of the maxAmountIn from historical price.
    uint32 public mizuchiX28Deviation = 2000;

    /// @notice Packed data for each NFT.
    /// @dev Includes NFT tier, multiplier, mint timestamp, mint cycle, burn cycle, and address that burned the NFT.
    mapping(uint256 => uint256) private _packedTokenData;

    // ------------------------------- EVENTS ------------------------------ //

    event Redeem(address account, uint256[] tokenIds);

    // ------------------------------- ERRORS ------------------------------ //

    error MintActive();
    error MintInactive();
    error Cooldown();
    error ZeroInput();
    error ZeroAddress();
    error InvalidTier();
    error Unauthorized();
    error Prohibited();
    error DataQueryForNonexistentToken();
    error TWAP();

    // ------------------------------ MODIFIERS ---------------------------- //

    modifier duringMint() {
        if (!isInitialMintActive()) revert MintInactive();
        _;
    }

    modifier afterMint() {
        if (MINT_END > block.timestamp) revert MintActive();
        _;
    }

    modifier onlyToken() {
        if (msg.sender != MIZUCHI) revert Unauthorized();
        _;
    }

    // ----------------------------- CONSTRUCTOR --------------------------- //

    constructor(address _owner, address _mizuchi, address _mizuchiBuyBurn, address _mizuchiHoard, string memory _contractURI, string memory __baseURI)
        ERC721A("Mizuchi", "MZI")
        Ownable(_owner)
    {
        if (_mizuchi == address(0)) revert ZeroAddress();
        if (_mizuchiBuyBurn == address(0)) revert ZeroAddress();
        if (_mizuchiHoard == address(0)) revert ZeroAddress();
        if (bytes(_contractURI).length == 0) revert ZeroInput();
        if (bytes(__baseURI).length == 0) revert ZeroInput();

        MIZUCHI = _mizuchi;
        MIZUCHI_BUY_BURN = _mizuchiBuyBurn;
        MIZUCHI_HOARD = _mizuchiHoard;
        contractURI = _contractURI;
        baseURI = __baseURI;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    /// @notice Mints NFTs using X28 tokens.
    /// @param tieredNfts List of NFTs to mint, represented by their tier number.
    function mintWithX28(uint8[] calldata tieredNfts) external duringMint nonReentrant {
        uint256 amount = tieredNfts.length;
        uint256 x28Price = _processNftTiers(tieredNfts, amount);
        IERC20(X28).safeTransferFrom(msg.sender, MIZUCHI, x28Price);
        IMizuchi(MIZUCHI).handleMint(x28Price);
        _mint(msg.sender, tieredNfts.length);
    }

    /// @notice Mints NFTs using TitanX tokens.
    /// @param tieredNfts List of NFTs to mint, represented by their tier number.
    function mintWithTitanX(uint8[] calldata tieredNfts) external duringMint nonReentrant {
        uint256 amount = tieredNfts.length;
        uint256 x28Price = _processNftTiers(tieredNfts, amount);
        IERC20(TITANX).safeTransferFrom(msg.sender, MIZUCHI, x28Price);
        IMizuchi(MIZUCHI).handleMint(x28Price);
        _mint(msg.sender, tieredNfts.length);
    }

    /// @notice Mints NFTs using Ethereum.
    /// @param tieredNfts List of NFTs to mint, represented by their tier number.
    /// @param deadline Deadline for the transaction.
    /// @dev Refunds TitanX if the amount swapped is greater than the price.
    function mintWithEth(uint8[] calldata tieredNfts, uint256 deadline) external payable duringMint nonReentrant {
        uint256 amount = tieredNfts.length;
        uint256 x28Price = _processNftTiers(tieredNfts, amount);
        _swapEthToTitanX(x28Price, MIZUCHI, deadline);
        IMizuchi(MIZUCHI).handleMint(x28Price);
        _mint(msg.sender, tieredNfts.length);
    }

    function mainMintWithMzi(uint8[] calldata tieredNfts) external afterMint nonReentrant {
        uint256 amount = tieredNfts.length;
        uint256 mziPrice = _processNftTiers(tieredNfts, amount);
        IERC20(MIZUCHI).safeTransferFrom(msg.sender, address(this), mziPrice);
        _mint(msg.sender, tieredNfts.length);
    }

    function mainMintWithX28(uint8[] calldata tieredNfts, uint256 maxAmountX28, uint256 deadline) external afterMint nonReentrant {
        uint256 amount = tieredNfts.length;
        IERC20(X28).safeTransferFrom(msg.sender, address(this), maxAmountX28);
        uint256 mziPrice = _processNftTiers(tieredNfts, amount);
        _swapX28ToMizuchi(maxAmountX28, mziPrice, deadline);
        _mint(msg.sender, tieredNfts.length);
    }

    function mainMintWithTitanX(uint8[] calldata tieredNfts, uint256 maxAmountTitanX, uint256 deadline) external afterMint nonReentrant {
        uint256 amount = tieredNfts.length;
        IERC20(TITANX).safeTransferFrom(msg.sender, address(this), maxAmountTitanX);
        _transformTitanXtoX28(maxAmountTitanX);
        uint256 mziPrice = _processNftTiers(tieredNfts, amount);
        _swapX28ToMizuchi(maxAmountTitanX, mziPrice, deadline);
        _mint(msg.sender, tieredNfts.length);
    }

    function mainMintWithEth(uint8[] calldata tieredNfts, uint256 maxAmountX28, uint256 deadline) external payable afterMint nonReentrant {
        uint256 amount = tieredNfts.length;
        _swapEthToTitanX(maxAmountX28, address(this), deadline);
        _transformTitanXtoX28(maxAmountX28);
        uint256 mziPrice = _processNftTiers(tieredNfts, amount);
        _swapX28ToMizuchi(maxAmountX28, mziPrice, deadline);
        _mint(msg.sender, tieredNfts.length);
    }

    /// @notice Redeem Mizuchi NFTs and receive Mizuchi tokens.
    /// @param tokenIds The list of token Ids to be redeemed.
    /// @dev Can only be called by the owner of the NFTs after 24 hours of mint.
    function redeem(uint256[] calldata tokenIds) external nonReentrant {
        (uint256 totalPayout, uint256 totalSerpentDue) = _redeemNfts(tokenIds);
        IERC20 mzi = IERC20(MIZUCHI);

        if (serpentDueStatus == 0) {
            mzi.safeTransfer(MIZUCHI_HOARD, totalSerpentDue);
        } else if (serpentDueStatus == 1) {
            mzi.safeTransfer(MIZUCHI_PAYOUT_POOL, totalSerpentDue);
        } else {
            IERC20Burnable(MIZUCHI).burn(totalSerpentDue);
        }
        mzi.safeTransfer(msg.sender, totalPayout);
        emit Redeem(msg.sender, tokenIds);
    }

    /// @notice Updates the current cycle.
    /// @return cycle Cycle that has been finalized.
    /// @return multiplierPool Total multiplier pool for the finalized cycle.
    /// @dev Only callable by Payout Pool contract.
    function updateCycle() external returns (uint32 cycle, uint256 multiplierPool) {
        if (msg.sender != MIZUCHI_PAYOUT_POOL) revert Unauthorized();
        cycle = currentCycle++;
        multiplierPool = totalMultipliers;
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Sets the number of seconds to look back for TWAP price calculations.
    /// @param limit The number of seconds to use for TWAP price lookback.
    function setSecondsAgo(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
        if (limit > 1 days) revert Prohibited();
        secondsAgo = limit;
    }

    /// @notice Sets the allowed price deviation for TWAP checks on ETH -> TitanX swaps.
    /// @param limit The allowed deviation in basis points (e.g., 500 = 5%).
    function setEthTitanXDeviation(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
        if (limit > 10000) revert Prohibited();
        ethTitanXDeviation = limit;
    }

    /// @notice Sets the allowed price deviation for TWAP checks on X28 -> Mizuchi swaps.
    /// @param limit The allowed deviation in basis points (e.g., 500 = 5%).
    function setMizuchiX28Deviation(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
        if (limit > 10000) revert Prohibited();
        mizuchiX28Deviation = limit;
    }

    /// @notice Sets a status for Serpent's Due logic.
    /// @param status Sepent Burn status: 0 - sent to Mizuchi's Hoard, 1 - sent to Payout Pool, 2 - burned.
    function setSerpentDueStatus(uint8 status) external onlyOwner {
        if (isSerpentRenounced || status > 2) revert Prohibited();
        serpentDueStatus = status;
    }

    /// @notice Renounces a function to set Serpent's Due burn status.
    function renounceSerpentBurn() external onlyOwner {
        isSerpentRenounced = true;
    }

    /// @notice Sets Mizuchi / X28 liquidity pool address.
    /// @dev Can only be called by Mizuchi contract.
    function setMizuchiX28Lp(address lpAddress) external onlyToken {
        MIZUCHI_X28_LP = lpAddress;
    }

    /// @notice Sets Mizuchi Payout Pool address.
    /// @dev Can only be called by Mizuchi contract.
    function setProtocolAddresses(address _mizuchiPayoutPool) external onlyToken {
        MIZUCHI_PAYOUT_POOL =  _mizuchiPayoutPool;
    }

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    /// @notice Returns if token mint is currently active.
    function isInitialMintActive() public view returns (bool) {
        return MINT_END > block.timestamp && MINT_START <= block.timestamp;
    }

    /// @notice Returns total number of burned nfts.
    function totalBurned() external view returns (uint256) {
        return _totalBurned();
    }

    /// @notice Returns the total number of NFTs per tier.
    /// @param start Token ID to start with.
    /// @param end Token ID to stop at (not included).
    /// @return total An array where each index corresponds to the total NFTs for a specific tier.
    /// @dev Should not be called by contracts.
    function getTotalNftsPerTiers(uint256 start, uint256 end) external view returns (uint256[] memory total) {
        uint256 totalTokenIds = _nextTokenId();
        if (end > totalTokenIds) end = totalTokenIds;
        total = new uint256[](8);
        for (uint256 tokenId = start; tokenId < end; tokenId++) {
            if (_exists(tokenId)) {
                total[_getNftTier(_packedTokenData[tokenId]) - 1]++;
            }
        }
    }

    /// @notice Returns token IDs owned by a specific account.
    /// @param account The address of the token owner.
    /// @param start Token ID to start with.
    /// @param end Token ID to stop at (not included).
    /// @return tokenIds An array of token IDs owned by the account.
    /// @dev Should not be called by contracts.
    function tokenIdsOf(address account, uint256 start, uint256 end) external view returns (uint256[] memory tokenIds) {
        uint256 totalTokenIds = _nextTokenId();
        if (end > totalTokenIds) end = totalTokenIds;
        uint256 userBalance = balanceOf(account);
        uint256[] memory _tokenIds = new uint256[](userBalance);
        if (userBalance == 0) return _tokenIds;
        uint256 counter;
        for (uint256 tokenId = start; tokenId < end; tokenId++) {
            if (_exists(tokenId) && ownerOf(tokenId) == account) {
                _tokenIds[counter] = tokenId;
                counter++;
                if (counter == userBalance) return _tokenIds;
            }
        }
        tokenIds = new uint256[](counter);
        for (uint64 i = 0; i < counter; i++) {
            tokenIds[i] = _tokenIds[i];
        }
    }

    /// @notice Returns the packed data for Token ID of the owner.
    /// @param tokenId Token ID to query.
    /// @param account Owner of token ID.
    /// @return tokenData Packed data for corresponding token ID.
    /// @return currentCycle_ Current NFT cycle.
    function getPackedTokenData(uint256 tokenId, address account) external view returns (uint256 tokenData, uint16 currentCycle_) {
        if (account == address(0)) revert ZeroAddress();
        tokenData = _packedTokenData[tokenId];
        currentCycle_ = currentCycle;
        if (_getNftBurnCycle(tokenData) == 0) {
            if (ownerOf(tokenId) != account) revert Unauthorized();
        } else {
            if (_getNftBurnAddress(tokenData) != account) revert Unauthorized();
        }
    }

    /// @notice Returns the packed data for Token IDs of the owner.
    /// @param tokenIds Array of Token IDs to query.
    /// @param account Owner of token IDs.
    /// @return data Array of packed data for corresponding token IDs.
    /// @return currentCycle_ Current NFT cycle.
    function batchGetPackedTokenData(uint256[] memory tokenIds, address account)
        external
        view
        returns (uint256[] memory data, uint16 currentCycle_)
    {
        if (account == address(0)) revert ZeroAddress();
        data = new uint256[](tokenIds.length);
        currentCycle_ = currentCycle;
        for (uint256 i = 0; i < tokenIds.length; i++) {
            uint256 tokenId = tokenIds[i];
            uint256 tokenData = _packedTokenData[tokenId];
            if (_getNftBurnCycle(tokenData) == 0) {
                if (ownerOf(tokenId) != account) revert Unauthorized();
            } else {
                if (_getNftBurnAddress(tokenData) != account) revert Unauthorized();
            }
            data[i] = tokenData;
        }
    }

    /// @notice Returns the decoded data for Token IDs.
    /// @param tokenIds Array of Token IDs to query.
    /// @return tiers Array of tiers for corresponding token IDs.
    /// @return multipliers Array of multipliers for corresponding token IDs.
    /// @return mintTimes Array of mint timestamps for corresponding token IDs.
    /// @return mintCycles Array of mint cycle IDs for corresponding token IDs.
    /// @return burnCycles Array of burn cycle IDs for corresponding token IDs.
    /// @return burnAddresses Array of burn wallet addresses of the owners who burned the token for corresponding token IDs.
    /// @return serpentDues Array of percentage values used in Serpent's Due calculations. 
    /// @dev Returns zero address if not burned.
    function batchGetTokenData(uint256[] memory tokenIds)
        external
        view
        returns (
            uint8[] memory tiers,
            uint16[] memory multipliers,
            uint32[] memory mintTimes,
            uint16[] memory mintCycles,
            uint16[] memory burnCycles,
            address[] memory burnAddresses,
            uint32[] memory serpentDues
        )
    {
        tiers = new uint8[](tokenIds.length);
        multipliers = new uint16[](tokenIds.length);
        mintTimes = new uint32[](tokenIds.length);
        mintCycles = new uint16[](tokenIds.length);
        burnCycles = new uint16[](tokenIds.length);
        burnAddresses = new address[](tokenIds.length);
        serpentDues = new uint32[](tokenIds.length);
        for (uint256 i = 0; i < tokenIds.length; i++) {
            uint256 tokenId = tokenIds[i];
            uint256 tokenData = _packedTokenData[tokenId];
            tiers[i] = _getNftTier(tokenData);
            multipliers[i] = _getNftMultiplier(tokenData);
            uint32 mintTime = _getNftMintTime(tokenData);
            if (mintTime == 0) revert DataQueryForNonexistentToken();
            mintTimes[i] = mintTime;
            mintCycles[i] = _getNftMintCycle(tokenData);
            burnCycles[i] = _getNftBurnCycle(tokenData);
            burnAddresses[i] = _getNftBurnAddress(tokenData);
            serpentDues[i] = _getSerpentDuePercentage(mintTime);
        }
    }

    /// @notice Returns a tier number for a specific token ID.
    /// @param tokenId Token ID of the token.
    /// @return Tier of the NFT.
    function getNftTier(uint256 tokenId) public view returns (uint8) {
        uint256 packedData = _packedTokenData[tokenId];
        return _getNftTier(packedData);
    }

    /// @notice Returns multiplier of specific token ID.
    /// @param tokenId Token ID of the NFT.
    /// @return Mint timestamp in seconds.
    function getNftMultiplier(uint256 tokenId) external view returns (uint16) {
        uint256 packedData = _packedTokenData[tokenId];
        return _getNftMultiplier(packedData);
    }

    /// @notice Returns timestamp of when the token ID was minted.
    /// @param tokenId Token ID of the NFT.
    /// @return Mint timestamp in seconds.
    function getNftMintTime(uint256 tokenId) external view returns (uint32) {
        uint256 packedData = _packedTokenData[tokenId];
        return _getNftMintTime(packedData);
    }

    /// @notice Returns cycle of when the token ID was minted.
    /// @param tokenId Token ID of the NFT.
    /// @return Cycle ID.
    function getNftMintCycle(uint256 tokenId) external view returns (uint16) {
        uint256 packedData = _packedTokenData[tokenId];
        return _getNftMintCycle(packedData);
    }

    /// @notice Returns cycle of when the token ID was burned.
    /// @param tokenId Token ID of the NFT.
    /// @return Cycle ID.
    function getNftBurnCycle(uint256 tokenId) external view returns (uint16) {
        uint256 packedData = _packedTokenData[tokenId];
        return _getNftBurnCycle(packedData);
    }

    /// @notice Returns address of the owner who burned token ID.
    /// @param tokenId Token ID of the NFT.
    /// @return Address of the owner.
    /// @dev Returns zero address if not burned.
    function getNftBurnAddress(uint256 tokenId) external view returns (address) {
        uint256 packedData = _packedTokenData[tokenId];
        return _getNftBurnAddress(packedData);
    }

    function tokenURI(uint256 tokenId) public view virtual override returns (string memory) {
        if (!_exists(tokenId)) revert URIQueryForNonexistentToken();
        return string(abi.encodePacked(baseURI, getNftTier(tokenId).toString(), ".json"));
    }

    function supportsInterface(bytes4 interfaceId) public view virtual override(IERC165, ERC721A) returns (bool) {
        return interfaceId == INTERFACE_ID_ERC165 || interfaceId == INTERFACE_ID_ERC721
            || interfaceId == INTERFACE_ID_ERC721Metadata || super.supportsInterface(interfaceId);
    }

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //

    function _startTokenId() internal view virtual override returns (uint256) {
        return 1;
    }

    function _processNftTiers(uint8[] calldata tieredNfts, uint256 amount)
        internal
        returns (uint256 pricePool)
    {
        if (amount == 0) revert ZeroInput();
        uint256 currentIndex = _nextTokenId();
        uint16 _currentCycle = currentCycle;
        for (uint256 i = 0; i < amount; i++) {
            uint8 tier = tieredNfts[i];
            (uint256 price, uint16 multiplier) = _getTierMintInfo(tier);
            pricePool += price;
            totalMultipliers += multiplier;
            _setNftMintData(currentIndex + i, tier, multiplier, _currentCycle);
        }
    }

    function _getTierMintInfo(uint8 tier) internal pure returns (uint256 price, uint16 multiplier) {
        if (tier == 1) return (10_000_000 ether, 1);
        if (tier == 2) return (50_000_000 ether, 5);
        if (tier == 3) return (100_000_000 ether, 10);
        if (tier == 4) return (500_000_000 ether, 50);
        if (tier == 5) return (1_000_000_000 ether, 100);
        if (tier == 6) return (5_000_000_000 ether, 500);
        if (tier == 7) return (10_000_000_000 ether, 1000);
        if (tier == 8) return (15_000_000_000 ether, 1500);

        revert InvalidTier();
    }

    function _redeemNfts(uint256[] memory tokenIds)
        internal
        returns (uint256 totalPayout, uint256 totalSerpentDue)
    {
        uint256 amount = tokenIds.length;
        if (amount == 0) revert ZeroInput();
        uint16 _currentCycle = currentCycle;
        address caller = msg.sender;
        for (uint256 i; i < amount; i++) {
            uint256 tokenId = tokenIds[i];
            if (ownerOf(tokenId) != caller) revert Unauthorized();
            uint256 tokenData = _packedTokenData[tokenId];
            (uint256 lockAmount, uint16 multiplier) = _getTierMintInfo(_getNftTier(tokenData));
            uint32 mintTime = _getNftMintTime(tokenData);
            totalPayout += lockAmount;
            totalMultipliers -= multiplier;
            totalSerpentDue += _calculateSerpentDue(lockAmount, mintTime);
            _updateBurnedPackedData(tokenId, tokenData, _currentCycle, caller);
            _burn(tokenId);
        }
        totalPayout -= totalSerpentDue;
    }

    function _updateBurnedPackedData(uint256 tokenId, uint256 packedData, uint16 burnCycle, address burnAddress) internal {
        packedData =
            (packedData & ~(BITMASK_BURN_CYCLE << BITPOS_BURN_CYCLE)) & ~(BITMASK_BURN_ADDRESS << BITPOS_BURN_ADDRESS);

        packedData |= (uint256(burnCycle) << BITPOS_BURN_CYCLE);
        packedData |= (uint256(uint160(burnAddress)) << BITPOS_BURN_ADDRESS);

        _packedTokenData[tokenId] = packedData;
    }

    function _calculateSerpentDue(uint256 lockAmount, uint160 mintTime) internal view returns (uint256) {
        uint32 daysPassed = _daysSince(mintTime);
        if (daysPassed == 0) revert Cooldown();
        if (daysPassed > 26) return _applyPercentage(lockAmount, SERPENT_DUE_DEFAULT);
        uint32 duePercentage = SERPENT_DUE_START - SERPENT_DUE_DECREASE * (daysPassed - 1);
        return _applyPercentage(lockAmount, duePercentage);
    }

    function _getSerpentDuePercentage(uint160 mintTime) internal view returns (uint32) {
        uint32 daysPassed = _daysSince(mintTime);
        if (daysPassed == 0) return 100;
        if (daysPassed > 26) return SERPENT_DUE_DEFAULT;
        return SERPENT_DUE_START - SERPENT_DUE_DECREASE * (daysPassed - 1);
    }

    function _daysSince(uint160 t) public view returns (uint32 daysPassed) {
        assembly {
            let currentTime := timestamp()
            daysPassed := div(sub(currentTime, t), 86400)
        }
    }

    function _getNftTier(uint256 packedData) internal pure returns (uint8) {
        return uint8(packedData & BITMASK_NFT_TIER);
    }

    function _getNftMultiplier(uint256 packedData) internal pure returns (uint16) {
        return uint16((packedData >> BITPOS_MULTIPLIER) & BITMASK_MULTIPLIER);
    }

    function _getNftMintTime(uint256 packedData) internal pure returns (uint32) {
        return uint32((packedData >> BITPOS_TIMESTAMP) & BITMASK_TIMESTAMP);
    }

    function _getNftMintCycle(uint256 packedData) internal pure returns (uint16) {
        return uint16((packedData >> BITPOS_MINT_CYCLE) & BITMASK_MINT_CYCLE);
    }

    function _getNftBurnCycle(uint256 packedData) internal pure returns (uint16) {
        return uint16((packedData >> BITPOS_BURN_CYCLE) & BITMASK_BURN_CYCLE);
    }

    function _getNftBurnAddress(uint256 packedData) internal pure returns (address) {
        return address(uint160((packedData >> BITPOS_BURN_ADDRESS) & BITMASK_BURN_ADDRESS));
    }

    function _setNftMintData(uint256 tokenId, uint8 nftTier, uint16 multiplier, uint16 mintCycle) internal {
        uint256 packedData = _packMintData(nftTier, multiplier, uint32(block.timestamp), mintCycle);
        _packedTokenData[tokenId] = packedData;
    }

    function _packMintData(uint8 nftTier, uint16 multiplier, uint32 mintTime, uint16 mintCycle) internal pure returns (uint256) {
        return (uint256(nftTier) << BITPOS_NFT_TIER) | uint256(mintTime) << BITPOS_TIMESTAMP | uint256(multiplier) << BITPOS_MULTIPLIER
            | (uint256(mintCycle) << BITPOS_MINT_CYCLE);
    }

    function _applyPercentage(uint256 amount, uint32 percents) internal pure returns (uint256) {
        return amount * percents / PERCENTAGE_BASE;
    }

    function _transformTitanXtoX28(uint256 amount) internal {
        IERC20(TITANX).safeIncreaseAllowance(X28, amount);
        IX28(X28).mintX28withTitanX(amount);
    }

    function _swapX28ToMizuchi(uint256 maxAmountIn, uint256 amountOut, uint256 deadline) internal {
        _twapCheckExactOutput(X28, MIZUCHI, maxAmountIn, amountOut, mizuchiX28Deviation, MIZUCHI_X28_LP);
        ISwapRouter.ExactOutputSingleParams memory params = ISwapRouter.ExactOutputSingleParams({
            tokenIn: X28,
            tokenOut: MIZUCHI,
            fee: POOL_FEE_1PERCENT,
            recipient: address(this),
            deadline: deadline,
            amountOut: amountOut,
            amountInMaximum: maxAmountIn,
            sqrtPriceLimitX96: 0
        });

        IERC20 x28 = IERC20(X28);
        x28.safeIncreaseAllowance(UNISWAP_V3_ROUTER, maxAmountIn);
        uint256 amountIn = ISwapRouter(UNISWAP_V3_ROUTER).exactOutputSingle(params);
        if (maxAmountIn > amountIn) {
            x28.safeTransfer(msg.sender, maxAmountIn - amountIn);
        }
    }

    function _swapEthToTitanX(uint256 amountOut, address receiver, uint256 deadline) internal {
        uint256 maxAmountIn = msg.value;
        IWETH9(WETH9).deposit{value: maxAmountIn}();
        _twapCheckExactOutput(WETH9, TITANX, maxAmountIn, amountOut, ethTitanXDeviation, TITANX_WETH_POOL);
        ISwapRouter.ExactOutputSingleParams memory params = ISwapRouter.ExactOutputSingleParams({
            tokenIn: WETH9,
            tokenOut: TITANX,
            fee: POOL_FEE_1PERCENT,
            recipient: receiver,
            deadline: deadline,
            amountOut: amountOut,
            amountInMaximum: maxAmountIn,
            sqrtPriceLimitX96: 0
        });

        IERC20 weth = IERC20(WETH9);
        weth.safeIncreaseAllowance(UNISWAP_V3_ROUTER, maxAmountIn);
        uint256 amountIn = ISwapRouter(UNISWAP_V3_ROUTER).exactOutputSingle(params);
        if (maxAmountIn > amountIn) {
            weth.safeTransfer(msg.sender, maxAmountIn - amountIn);
        }
    }

    function _twapCheckExactOutput(
        address tokenIn,
        address tokenOut,
        uint256 maxAmountIn,
        uint256 amountOut,
        uint32 deviation,
        address poolAddress
    ) internal view {
        uint32 _secondsAgo = secondsAgo;

        uint32 oldestObservation = OracleLibrary.getOldestObservationSecondsAgo(poolAddress);
        if (oldestObservation < _secondsAgo) {
            _secondsAgo = oldestObservation;
        }

        (int24 arithmeticMeanTick,) = OracleLibrary.consult(poolAddress, _secondsAgo);
        uint160 sqrtPriceX96 = TickMath.getSqrtRatioAtTick(arithmeticMeanTick);
        uint256 twapAmountIn =
            OracleLibrary.getQuoteForSqrtRatioX96(sqrtPriceX96, uint128(amountOut), tokenOut, tokenIn);

        uint256 upperBound = (maxAmountIn * (BPS_BASE + deviation)) / BPS_BASE;

        if (upperBound < twapAmountIn) revert TWAP();
    }
}
