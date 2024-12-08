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
import "./interfaces/IMizuchi.sol";
import "./interfaces/IWETH9.sol";
import "./interfaces/IX28.sol";
import "./interfaces/IERC20Burnable.sol";
import "./lib/OracleLibrary.sol";
import "./lib/TickMath.sol";
import "./lib/constants.sol";

/// @title Mizuchi NFT Contract
contract MizuchiNFT is ERC721A, Ownable2Step, ReentrancyGuard, ERC721Holder, IERC165 {
    using SafeERC20 for IERC20;
    using SafeERC20 for IERC20Burnable;
    using Strings for uint8;

    // -------------------------- STATE VARIABLES -------------------------- //

    address public MIZUCHI;
    address public MIZUCHI_BUY_BURN;
    address public MIZUCHI_HOARD;

    string public contractURI;
    string public baseURI;

    /// @notice Time used for TWAP calculation.
    uint32 public secondsAgo = 5 * 60;
    /// @notice Allowed deviation of the maxAmountIn from historical price.
    uint32 public ethTitanXDeviation = 1000;
    /// @notice Allowed deviation of the maxAmountIn from historical price.
    uint32 public mizuchiX28Deviation = 2000;

    /// @notice Packed data for each NFT.
    /// @dev Includes NFT tier and minting timestamp.
    mapping(uint256 => uint256) private _packedTokenData;

    mapping(uint256 tokenId => bool) public serpentPaid;

    // ------------------------------- EVENTS ------------------------------ //

    event Deposit(address account, uint256[] tokenIds);
    event Withdrawal(address account, uint256[] tokenIds);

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
        if (!isMintActive()) revert MintInactive();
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

    constructor(address _owner, address _mizuchi, string memory _contractURI, string memory _baseURI)
        ERC721A("Mizuchi", "MZI")
        Ownable(_owner)
    {
        if (_mizuchi == address(0)) revert ZeroAddress();
        if (bytes(_contractURI).length == 0) revert ZeroInput();
        if (bytes(_baseURI).length == 0) revert ZeroInput();

        contractURI = _contractURI;
        baseURI = _baseURI;
        MIZUCHI = _mizuchi;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    /// @notice Mints NFTs using X28 tokens.
    /// @param tieredNfts List of NFTs to mint, represented by their tier number.
    function mintWithX28(uint8[] calldata tieredNfts) public duringMint {
        uint256 amount = tieredNfts.length;
        uint160 currentTime = uint160(block.timestamp);
        uint256 x28Price = _processNftTiers(tieredNfts, amount, currentTime);
        IERC20(X28).safeTransferFrom(msg.sender, MIZUCHI, x28Price);
        IMizuchi(MIZUCHI).handleMint(x28Price);
        _mint(msg.sender, tieredNfts.length);
    }

    /// @notice Mints NFTs using TitanX tokens.
    /// @param tieredNfts List of NFTs to mint, represented by their tier number.
    function mintWithTitanX(uint8[] calldata tieredNfts) public duringMint {
        uint256 amount = tieredNfts.length;
        uint160 currentTime = uint160(block.timestamp);
        uint256 x28Price = _processNftTiers(tieredNfts, amount, currentTime);
        IERC20(TITANX).safeTransferFrom(msg.sender, MIZUCHI, x28Price);
        IMizuchi(MIZUCHI).handleMint(x28Price);
        _mint(msg.sender, tieredNfts.length);
    }

    /// @notice Mints NFTs using Ethereum.
    /// @param tieredNfts List of NFTs to mint, represented by their tier number.
    /// @param deadline Deadline for the transaction.
    /// @dev Refunds TitanX if the amount swapped is greater than the price.
    function mintWithEth(uint8[] calldata tieredNfts, uint256 deadline) public payable duringMint {
        uint256 amount = tieredNfts.length;
        uint160 currentTime = uint160(block.timestamp);
        uint256 x28Price = _processNftTiers(tieredNfts, amount, currentTime);
        _swapEthToTitanX(x28Price, deadline);
        IMizuchi(MIZUCHI).handleMint(x28Price);
        _mint(msg.sender, tieredNfts.length);
    }

    /// @notice Depoists Mizuchi NFTs to the Wyrmhole and pays out Mizuchi tokens.
    /// @param tokenIds The list of token Ids to be deposited.
    /// @dev Can only be called by the owner of the NFTs after 24 hours of mint.
    function deposit(uint256[] calldata tokenIds) external nonReentrant {
        (uint256 totalPayout, uint256 totalSerpentDue) = _addNftsToWyrmhole(tokenIds);
        IERC20 mzi = IERC20(MIZUCHI);
        mzi.safeTransfer(MIZUCHI_HOARD, totalSerpentDue);
        mzi.safeTransfer(msg.sender, totalPayout);
        emit Deposit(msg.sender, tokenIds);
    }

    /// @notice Withdraws Mizuchi NFTs from the Wyrmhole for a price paid in Mizuchi tokens.
    /// @param tokenIds The list of token Ids to be withdrawn.
    function withdrawWithMzi(uint256[] calldata tokenIds) external nonReentrant afterMint {
        (uint256 totalPrice, uint256 totalSerpentDue) = _removeNftsFromWyrmhole(tokenIds);
        IERC20 mzi = IERC20(MIZUCHI);
        mzi.safeTransferFrom(msg.sender, address(this), totalPrice);
        mzi.safeTransfer(MIZUCHI_HOARD, totalSerpentDue);
        emit Withdrawal(msg.sender, tokenIds);
    }

    /// @notice Withdraws Mizuchi NFTs from the Wyrmhole for a price paid in X28 tokens.
    /// @param tokenIds The list of token Ids to be withdrawn.
    /// @param maxAmountX28 Max X28 amount to use for the swap.
    /// @param deadline Deadline for the transaction.
    function withdrawWithX28(uint256[] calldata tokenIds, uint256 maxAmountX28, uint256 deadline)
        external
        nonReentrant
        afterMint
    {
        IERC20(X28).safeTransferFrom(msg.sender, address(this), maxAmountX28);
        (uint256 totalPrice, uint256 totalBurnFee) = _removeNftsFromWyrmhole(tokenIds);
        _swapX28ToMizuchi(maxAmountX28, totalPrice, deadline);
        IERC20Burnable(MIZUCHI).burn(totalBurnFee);
        emit Withdrawal(msg.sender, tokenIds);
    }

    /// @notice Withdraws Mizuchi NFTs from the Wyrmhole for a price paid in TitanX tokens.
    /// @param tokenIds The list of token Ids to be withdrawn.
    /// @param maxAmountTitanX Max TitanX amount to use for the swap.
    /// @param deadline Deadline for the transaction.
    /// @dev Refunds excess in X28 tokens.
    function withdrawWithTitanX(uint256[] calldata tokenIds, uint256 maxAmountTitanX, uint256 deadline)
        external
        nonReentrant
        afterMint
    {
        IERC20 titanX = IERC20(TITANX);
        titanX.safeTransferFrom(msg.sender, address(this), maxAmountTitanX);
        titanX.safeIncreaseAllowance(X28, maxAmountTitanX);
        IX28(X28).mintX28withTitanX(maxAmountTitanX);
        (uint256 totalPrice, uint256 totalBurnFee) = _removeNftsFromWyrmhole(tokenIds);
        _swapX28ToMizuchi(maxAmountTitanX, totalPrice, deadline);
        IERC20Burnable(MIZUCHI).burn(totalBurnFee);
        emit Withdrawal(msg.sender, tokenIds);
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Sets the Mizuchi Protocol addresses.
    /// @param _buyBurn The address of the Buy, Burn & Fuel contract.
    /// @param _hoard The address of the Mizuchi's Hoard contract.
    function setProtocolAddresses(address _buyBurn, address _hoard) external onlyToken {
        MIZUCHI_BUY_BURN = _buyBurn;
        MIZUCHI_HOARD = _hoard;
    }

    /// @notice Sets the number of seconds to look back for TWAP price calculations.
    /// @param limit The number of seconds to use for TWAP price lookback.
    function setSecondsAgo(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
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

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    /// @notice Returns if token mint is currently active.
    function isMintActive() public view returns (bool) {
        return MINT_END > block.timestamp && MINT_START <= block.timestamp;
    }

    /// @notice Returns the total number of NFTs per tier.
    /// @param start Token id to start with.
    /// @param limit Limit of the results returned.
    /// @return total An array where each index corresponds to the total NFTs for a specific tier.
    /// @dev Should not be called by contracts.
    function getTotalNftsPerTiers(uint256 start, uint256 limit) external view returns (uint256[] memory total) {
        uint256 totalTokenIds = _nextTokenId();
        uint256 end = start + limit > totalTokenIds ? totalTokenIds : start + limit;
        total = new uint256[](8);
        for (uint256 tokenId = start; tokenId < end; tokenId++) {
            if (_exists(tokenId)) {
                total[_getNftTier(_packedTokenData[tokenId]) - 1]++;
            }
        }
    }

    /// @notice Returns all token IDs owned by a specific account.
    /// @param account The address of the token owner.
    /// @return tokenIds An array of token IDs owned by the account.
    /// @dev Should not be called by contracts.
    function tokenIdsOf(address account) external view returns (uint256[] memory tokenIds) {
        uint256 totalTokenIds = _nextTokenId();
        uint256 userBalance = balanceOf(account);
        tokenIds = new uint256[](userBalance);
        if (userBalance == 0) return tokenIds;
        uint256 counter;
        for (uint256 tokenId = 1; tokenId < totalTokenIds; tokenId++) {
            if (_exists(tokenId) && ownerOf(tokenId) == account) {
                tokenIds[counter] = tokenId;
                counter++;
                if (counter == userBalance) return tokenIds;
            }
        }
    }

    /// @notice Returns the total number of NFTs burned.
    function totalBurned() external view returns (uint256) {
        return _totalBurned();
    }

    /// @notice Returns the packed data for Token IDs of the owner.
    /// @param tokenId Array of Token IDs to query.
    /// @param account Owner of token IDs.
    /// @return data Array of packed data for corresponding token IDs.
    /// @dev Returns zero address if not burned.
    function getPackedTokenData(uint256 tokenId, address account) external view returns (uint256) {
        uint256 tokenData = _packedTokenData[tokenId];
        if (ownerOf(tokenId) != account) revert Unauthorized();
        return (tokenData);
    }

    /// @notice Returns the packed data for Token IDs of the owner.
    /// @param tokenIds Array of Token IDs to query.
    /// @param account Owner of token IDs.
    /// @return data Array of packed data for corresponding token IDs.
    /// @dev Returns zero address if not burned.
    function batchGetPackedTokenData(uint256[] memory tokenIds, address account)
        external
        view
        returns (uint256[] memory data)
    {
        data = new uint256[](tokenIds.length);
        for (uint256 i = 0; i < tokenIds.length; i++) {
            uint256 tokenId = tokenIds[i];
            uint256 tokenData = _packedTokenData[tokenId];
            if (ownerOf(tokenId) != account) revert Unauthorized();
            data[i] = tokenData;
        }
        return (data);
    }

    /// @notice Returns the decoded data for Token IDs.
    /// @param tokenIds Array of Token IDs to query.
    /// @return tiers Array of tiers for corresponding token IDs.
    /// @return mintTs Array of minting timestamps for corresponding token IDs.
    /// @dev Returns zero address if not burned.
    function batchGetTokenData(uint256[] memory tokenIds)
        external
        view
        returns (uint8[] memory tiers, uint160[] memory mintTs)
    {
        tiers = new uint8[](tokenIds.length);
        mintTs = new uint160[](tokenIds.length);
        for (uint256 i = 0; i < tokenIds.length; i++) {
            uint256 tokenId = tokenIds[i];
            uint256 tokenData = _packedTokenData[tokenId];
            tiers[i] = _getNftTier(tokenData);
            uint160 mintT = _getMintTime(tokenData);
            if (mintT == 0) revert DataQueryForNonexistentToken();
            mintTs[i] = mintT;
        }
    }

    /// @notice Returns a tier number for a specific token ID.
    /// @param tokenId Token ID of the token.
    /// @return Tier of the NFT.
    function getNftTier(uint256 tokenId) public view returns (uint8) {
        uint256 packedData = _packedTokenData[tokenId];
        return _getNftTier(packedData);
    }

    /// @notice Returns timestamp of when the token ID was minted.
    /// @param tokenId Token ID of the NFT.
    /// @return Mint timestamp in seconds.
    function getMintTime(uint256 tokenId) public view returns (uint160) {
        uint256 packedData = _packedTokenData[tokenId];
        return _getMintTime(packedData);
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

    function _processNftTiers(uint8[] calldata tieredNfts, uint256 amount, uint160 currentTime)
        internal
        returns (uint256 x28Pool)
    {
        if (amount == 0) revert ZeroInput();
        uint256 currentIndex = _nextTokenId();
        for (uint256 i = 0; i < amount; i++) {
            uint8 tier = tieredNfts[i];
            x28Pool += _getTierPrice(tier);
            _setNftMintData(currentIndex + i, tier, currentTime);
        }
    }

    function _getTierPrice(uint8 tier) internal pure returns (uint256) {
        if (tier == 1) return 10_000_000 ether;
        if (tier == 2) return 50_000_000 ether;
        if (tier == 3) return 100_000_000 ether;
        if (tier == 4) return 500_000_000 ether;
        if (tier == 5) return 1_000_000_000 ether;
        if (tier == 6) return 5_000_000_000 ether;
        if (tier == 7) return 10_000_000_000 ether;
        if (tier == 8) return 15_000_000_000 ether;

        revert InvalidTier();
    }

    function _addNftsToWyrmhole(uint256[] memory tokenIds)
        internal
        returns (uint256 totalPayout, uint256 totalSerpentDue)
    {
        uint256 amount = tokenIds.length;
        if (amount == 0) revert ZeroInput();
        address caller = msg.sender;
        uint32 currentDay = _daysSince(MINT_START);

        if (currentDay > 34) { /// IS IT 34 ????
            for (uint256 i; i < amount; i++) {
                uint256 tokenId = tokenIds[i];
                if (ownerOf(tokenId) != caller) revert Unauthorized();
                uint256 lockAmount = _getTierPrice(getNftTier(tokenId));
                totalPayout += lockAmount;
                totalSerpentDue += _applyPercentage(lockAmount, BURN_FEE_DEFAULT);
                this.safeTransferFrom(caller, address(this), tokenId);
            }
        } else {
            for (uint256 i; i < amount; i++) {
                uint256 tokenId = tokenIds[i];
                if (ownerOf(tokenId) != caller) revert Unauthorized();
                uint256 tokenData = _packedTokenData[tokenId];
                uint256 lockAmount = _getTierPrice(_getNftTier(tokenData));
                uint160 mintTime = _getMintTime(tokenData);
                totalPayout += lockAmount;
                totalSerpentDue += _calculateSerpentDue(tokenId, lockAmount, mintTime);
                serpentPaid[tokenId] = true;
                this.safeTransferFrom(caller, address(this), tokenId);
            }
        }
        totalPayout -= totalSerpentDue;
    }

    function _calculateSerpentDue(uint256 tokenId, uint256 lockAmount, uint160 mintTime) internal view returns (uint256) {
        uint32 daysPassed = _daysSince(mintTime);
        if (daysPassed == 0) revert Cooldown();
        if (daysPassed > 26) return _applyPercentage(lockAmount, BURN_FEE_DEFAULT);
        if (serpentPaid[tokenId]) return _applyPercentage(lockAmount, BURN_FEE_DEFAULT);
        uint32 burnFeePercentage = BURN_FEE_START - BURN_FEE_DECREASE * (daysPassed - 1);
        return _applyPercentage(lockAmount, burnFeePercentage);
    }

    function _daysSince(uint160 t) public view returns (uint32 daysPassed) {
        assembly {
            let currentTime := timestamp()
            daysPassed := div(sub(currentTime, t), 86400)
        }
    }

    function _removeNftsFromWyrmhole(uint256[] memory tokenIds)
        internal
        returns (uint256 totalPrice, uint256 totalSerpentDue)
    {
        uint256 amount = tokenIds.length;
        if (amount == 0) revert ZeroInput();
        address caller = msg.sender;

        for (uint256 i; i < amount; i++) {
            uint256 tokenId = tokenIds[i];
            uint256 lockAmount = _getTierPrice(getNftTier(tokenId));
            totalPrice += lockAmount;
            totalSerpentDue += _applyPercentage(lockAmount, BURN_FEE_DEFAULT);
            this.safeTransferFrom(address(this), caller, tokenId);
        }
        totalPrice += totalSerpentDue;
    }

    function _getNftTier(uint256 packedData) internal pure returns (uint8) {
        return uint8(packedData & BITMASK_NFT_TIER);
    }

    function _getMintTime(uint256 packedData) internal pure returns (uint160) {
        return uint160((packedData >> BITPOS_TIMESTAMP) & BITMASK_TIMESTAMP);
    }

    function _setNftMintData(uint256 tokenId, uint8 nftTier, uint160 mintTime) internal {
        uint256 packedData = _packMintData(nftTier, mintTime);
        _packedTokenData[tokenId] = packedData;
    }

    function _packMintData(uint8 nftTier, uint160 mintTime) internal pure returns (uint256) {
        return (uint256(nftTier) << BITPOS_NFT_TIER) | uint256(mintTime) << BITPOS_TIMESTAMP;
    }

    function _applyPercentage(uint256 amount, uint32 percents) internal pure returns (uint256) {
        return amount * percents / PERCENTAGE_BASE;
    }

    function _swapX28ToMizuchi(uint256 maxAmountIn, uint256 amountOut, uint256 deadline) internal {
        _twapCheckExactOutput(X28, MIZUCHI, maxAmountIn, amountOut, mizuchiX28Deviation);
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

    function _swapEthToTitanX(uint256 amountOut, uint256 deadline) internal {
        uint256 maxAmountIn = msg.value;
        IWETH9(WETH9).deposit{value: maxAmountIn}();
        _twapCheckExactOutput(WETH9, TITANX, maxAmountIn, amountOut, ethTitanXDeviation);
        ISwapRouter.ExactOutputSingleParams memory params = ISwapRouter.ExactOutputSingleParams({
            tokenIn: WETH9,
            tokenOut: TITANX,
            fee: POOL_FEE_1PERCENT,
            recipient: MIZUCHI,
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
        uint32 deviation
    ) internal view {
        address poolAddress = IUniswapV3Factory(UNISWAP_V3_FACTORY).getPool(tokenIn, tokenOut, POOL_FEE_1PERCENT);
        uint32 _secondsAgo = secondsAgo;

        uint32 oldestObservation = OracleLibrary.getOldestObservationSecondsAgo(poolAddress);
        if (oldestObservation < _secondsAgo) {
            _secondsAgo = oldestObservation;
        }

        (int24 arithmeticMeanTick,) = OracleLibrary.consult(poolAddress, _secondsAgo);
        uint160 sqrtPriceX96 = TickMath.getSqrtRatioAtTick(arithmeticMeanTick);
        uint256 twapAmountIn =
            OracleLibrary.getQuoteForSqrtRatioX96(sqrtPriceX96, uint128(amountOut), tokenOut, tokenIn);

        uint256 upperBound = (maxAmountIn * (10000 + deviation)) / 10000;

        if (upperBound < twapAmountIn) revert TWAP();
    }
}
