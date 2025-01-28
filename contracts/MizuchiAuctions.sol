// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@uniswap/v3-periphery/contracts/interfaces/ISwapRouter.sol";
import "./interfaces/IMizuchiHoard.sol";
import "./interfaces/IWETH9.sol";
import "./interfaces/IX28.sol";
import "./lib/OracleLibrary.sol";
import "./lib/TickMath.sol";
import "./lib/Time.sol";
import "./lib/constants.sol";

/// @title Mizuchi Auctions Contract
contract MizuchiAuctions is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // -------------------------- STATE VARIABLES -------------------------- //

    struct DayInfo {
        uint128 allocation;
        uint128 totalDeposited;
    }

    struct DepositInfo {
        uint248 amount;
        bool cooldown;
    }

    address public immutable MIZUCHI;
    address public immutable LGNDX_BUY_BURN;
    address public immutable MIZUCHI_HOARD;
    address public immutable MIZUCHI_BUY_BURN;

    /// @notice Time used for TWAP calculation.
    uint32 public secondsAgo = 5 * 60;

    /// @notice Allowed deviation of the minAmountOut from historical price.
    uint32 public deviation = 2000;

    /// @notice Total amount of X28 deposited in the auctions.
    uint256 public totalX28Deposited;

    /// @notice Stores amount of deposited tokens by user on a specific day.
    mapping(address => mapping(uint32 day => DepositInfo)) public depositOf;

    /// @notice Stores general stats per an auction day.
    /// @return allocation Amount of MZI tokens allocated for an auction day.
    /// @return totalDeposited Amount of total X28 tokens deposited in an auction day.
    mapping(uint32 day => DayInfo) public dailyStats;

    // ------------------------------- EVENTS ------------------------------ //

    event UserDeposit(address indexed user, uint256 indexed amount, uint32 indexed day);
    event UserClaimed(address indexed user, uint256 indexed amount, uint32 indexed day);

    // ------------------------------- ERRORS ------------------------------ //

    error AuctionsInactive();
    error NotAvailable();
    error NothingToClaim();
    error ZeroAddress();
    error ZeroInput();
    error Prohibited();
    error Cooldown();
    error TWAP();

    // ----------------------------- CONSTRUCTOR --------------------------- //

    constructor(address _owner, address _mizuchi, address _mizuchiBuyBurn, address _mizuchiHoard, address _lgndxBuyBurn) Ownable(_owner) {
        if (_mizuchi == address(0)) revert ZeroAddress();
        if (_mizuchiBuyBurn == address(0)) revert ZeroAddress();
        if (_mizuchiHoard == address(0)) revert ZeroAddress();
        if (_lgndxBuyBurn == address(0)) revert ZeroAddress();

        MIZUCHI = _mizuchi;
        MIZUCHI_BUY_BURN = _mizuchiBuyBurn;
        MIZUCHI_HOARD = _mizuchiHoard;
        LGNDX_BUY_BURN = _lgndxBuyBurn;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    /// @notice Enter todays auction using X28 tokens.
    /// @param amount Amount of tokens to enter the auction with.
    function depositX28(uint128 amount) external {
        if (amount == 0) revert ZeroInput();
        uint32 currentDay = _getCurrentDay();
        DayInfo storage current = _getCurrentDayStats();
        address user = msg.sender;
        IERC20 x28 = IERC20(X28);

        uint256 lgndXBuyBurnAmount = _applyPercentage(amount, LGNDX_BUY_BURN_PERCENT);
        uint256 genesisAmount = _applyPercentage(amount, GENESIS_PERCENT);
        uint256 buyBurnAmount = amount - lgndXBuyBurnAmount - genesisAmount;
        x28.safeTransferFrom(user, MIZUCHI_BUY_BURN, buyBurnAmount);
        x28.safeTransferFrom(user, LGNDX_BUY_BURN, lgndXBuyBurnAmount);
        x28.safeTransferFrom(user, owner(), genesisAmount);
        
        current.totalDeposited += amount;
        _writeDepositData(user, amount, currentDay);
        emit UserDeposit(user, amount, currentDay);
    }

    /// @notice Enter todays auction using TitanX tokens.
    /// @param amount Amount of tokens to enter the auction with.
    function depositTitanX(uint128 amount) external {
        if (amount == 0) revert ZeroInput();
        uint32 currentDay = _getCurrentDay();
        address user = msg.sender;
        DayInfo storage current = _getCurrentDayStats();

        IERC20(TITANX).safeTransferFrom(user, address(this), amount);
        _transformTitanXtoX28(amount);
        _distributeX28(amount);

        current.totalDeposited += amount;
        _writeDepositData(user, amount, currentDay);
        emit UserDeposit(user, amount, currentDay);
    }

    /// @notice Enter todays auction using ETH.
    /// @param minAmountOut Minimum amount of TitanX tokens to receive from ETH -> TitanX swap.
    /// @param deadline Deadline for executing the swap.
    function depositEth(uint256 minAmountOut, uint256 deadline) external payable {
        if (msg.value == 0) revert ZeroInput();
        uint32 currentDay = _getCurrentDay();
        address user = msg.sender;
        DayInfo storage current = _getCurrentDayStats();
        
        uint256 amount = _swapETHForTitanX(msg.value, minAmountOut, deadline);
        _transformTitanXtoX28(amount);
        _distributeX28(amount);

        current.totalDeposited += uint128(amount);
        _writeDepositData(user, uint128(amount), currentDay);
        emit UserDeposit(msg.sender, amount, currentDay);
    }

    /// @notice Claims MZI received from an auction.
    /// @param auctionDay The day of the auction.
    function claim(uint32 auctionDay) public nonReentrant {
        address user = msg.sender;
        uint32 currentDay = _getCurrentDay();
        if (auctionDay >= currentDay) revert NotAvailable();
        DepositInfo storage deposit = depositOf[user][auctionDay];
        if (deposit.cooldown && block.timestamp < _getCooldownEnd(auctionDay)) revert Cooldown();
        uint256 payout = _calculateAuctionPayout(deposit.amount, auctionDay);
        if (payout == 0) revert NothingToClaim();
        IERC20(MIZUCHI).safeTransfer(msg.sender, payout);

        deposit.amount = 0;
        emit UserClaimed(msg.sender, payout, auctionDay);
    }

    /// @notice Claims MZI received from multiple auctions.
    /// @param auctionDays List of auction days to claim.
    function batchClaim(uint32[] calldata auctionDays) external nonReentrant {
        address user = msg.sender;
        uint32 currentDay = _getCurrentDay();
        uint256 numAuctions = auctionDays.length;
        uint256 totalPayout;
        for (uint256 i; i < numAuctions; ++i) {
            uint32 auctionDay = auctionDays[i];
            if (auctionDay >= currentDay) revert NotAvailable();
            DepositInfo storage deposit = depositOf[user][auctionDay];
            if (deposit.cooldown && block.timestamp < _getCooldownEnd(auctionDay)) revert Cooldown();
            uint256 payout = _calculateAuctionPayout(deposit.amount, auctionDay);
            if (payout == 0) revert NothingToClaim();
            totalPayout += payout;
            deposit.amount = 0;
            emit UserClaimed(msg.sender, payout, auctionDay);
        }
        IERC20(MIZUCHI).safeTransfer(msg.sender, totalPayout);
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Sets the number of seconds to look back for TWAP price calculations.
    /// @param limit The number of seconds to use for TWAP price lookback.
    function setSecondsAgo(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
        if (limit > 1 days) revert Prohibited();
        secondsAgo = limit;
    }

    /// @notice Sets the allowed price deviation for TWAP checks.
    /// @param limit The allowed deviation in basis points (e.g., 500 = 5%).
    function setDeviation(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
        if (limit > BPS_BASE) revert Prohibited();
        deviation = limit;
    }

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    /// @notice Returns an amount of MZI tokens claimable by the user for a specific auction day.
    /// @param account Address of the user.
    /// @param auctionDay Day of the auction.
    function getAuctionPayout(address account, uint32 auctionDay) public view returns (uint256) {
        return _calculateAuctionPayout(depositOf[account][auctionDay].amount, auctionDay);
    }

    /// @notice Returns total amount of MZI tokens claimable by the user for a list of auction days.
    /// @param account Address of the user.
    /// @param auctionDays List of auction days.
    function batchGetAuctionPayout(address account, uint32[] calldata auctionDays) public view returns (uint256 totalClaim) {
        for (uint256 i; i < auctionDays.length; ++i) {
            totalClaim += getAuctionPayout(account, auctionDays[i]);
        }
    }

    /// @notice Returns information about auction participation for a specific user.
    /// @param account Address of the user.
    /// @param auctionDays Days to query information for.
    /// @return claimed Has the reward for the day been claimed already.
    /// @return claimableRewards Amount of rewards to be claimed.
    /// @return claimTimes If auction was entered in the last hour this value will show the timestamp when claim will be available.
    function batchGetAuctionStatus(address account, uint32[] calldata auctionDays) external view returns (bool[] memory claimed, uint256[] memory claimableRewards, uint256[] memory claimTimes) {
        claimed = new bool[](auctionDays.length);
        claimableRewards = new uint256[](auctionDays.length);
        claimTimes = new uint256[](auctionDays.length);
        for (uint i = 0; i < auctionDays.length; i++) {
            uint32 day = auctionDays[i];
            DepositInfo memory deposit = depositOf[account][day];
            if (deposit.amount == 0) {
                claimed[i] = true;
                continue;
            }
            claimableRewards[i] = _calculateAuctionPayout(deposit.amount, day);
            if (deposit.cooldown) {
                claimTimes[i] = _getCooldownEnd(day);
            }
        }
    }

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //

    function _getCurrentDayStats() internal returns (DayInfo storage current) {
        if (MINT_END > Time.blockTs()) revert AuctionsInactive();
        current = dailyStats[_getCurrentDay()];
        if (current.allocation != 0) return current;
        uint256 amountForAuction = IMizuchiHoard(MIZUCHI_HOARD).fundAuction();
        current.allocation = uint128(amountForAuction);
    }

    function _calculateAuctionPayout(uint248 depositAmount, uint32 auctionDay) internal view returns (uint256) {
        DayInfo memory stats = dailyStats[auctionDay];
        if (stats.totalDeposited == 0) return 0;
        return (depositAmount * stats.allocation) / stats.totalDeposited;
    }

    function _getCurrentDay() internal view returns (uint32) {
        if (block.timestamp < MINT_END) revert AuctionsInactive();
        return Time.daysSince(MINT_END) + 1;
    }

    function _getRestrictionTime(uint32 day) internal pure returns (uint256) {
        return MINT_END + (day * 1 days) - 3601;
    }

    function _getCooldownEnd(uint32 day) internal pure returns (uint256) {
        return MINT_END + (day * 1 days) + 3600;
    }

    function _writeDepositData(address account, uint248 amount, uint32 currentDay) internal {
        DepositInfo storage currentDeposit = depositOf[account][currentDay];
        currentDeposit.amount += amount;
        if (block.timestamp > _getRestrictionTime(currentDay)) currentDeposit.cooldown = true;
        totalX28Deposited += amount;
    }

    function _transformTitanXtoX28(uint256 amount) internal {
        IERC20(TITANX).safeIncreaseAllowance(X28, amount);
        IX28(X28).mintX28withTitanX(amount);
    }

    function _applyPercentage(uint256 amount, uint8 percents) internal pure returns (uint256) {
        return amount * percents / PERCENTAGE_BASE;
    }

    function _distributeX28(uint256 amount) internal {
        uint256 lgndXBuyBurnAmount = _applyPercentage(amount, LGNDX_BUY_BURN_PERCENT);
        uint256 genesisAmount = _applyPercentage(amount, GENESIS_PERCENT);
        uint256 buyBurnAmount = amount - lgndXBuyBurnAmount - genesisAmount;

        IERC20 x28 = IERC20(X28);
        x28.safeTransfer(MIZUCHI_BUY_BURN, buyBurnAmount);
        x28.safeTransfer(LGNDX_BUY_BURN, lgndXBuyBurnAmount);
        x28.safeTransfer(owner(), genesisAmount);
    }

    function _swapETHForTitanX(uint256 amountIn, uint256 minAmountOut, uint256 deadline) internal returns (uint256) {
        IWETH9(WETH9).deposit{value: amountIn}();
        _twapCheck(WETH9, TITANX, amountIn, minAmountOut);
        ISwapRouter.ExactInputSingleParams memory params = ISwapRouter.ExactInputSingleParams({
            tokenIn: WETH9,
            tokenOut: TITANX,
            fee: POOL_FEE_1PERCENT,
            recipient: address(this),
            deadline: deadline,
            amountIn: amountIn,
            amountOutMinimum: minAmountOut,
            sqrtPriceLimitX96: 0
        });
        IERC20(WETH9).safeIncreaseAllowance(UNISWAP_V3_ROUTER, amountIn);
        return ISwapRouter(UNISWAP_V3_ROUTER).exactInputSingle(params);
    }

    function _twapCheck(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut) internal view {
        address poolAddress = TITANX_WETH_POOL;
        uint32 _secondsAgo = secondsAgo;
        uint32 oldestObservation = OracleLibrary.getOldestObservationSecondsAgo(poolAddress);
        if (oldestObservation < _secondsAgo) {
            _secondsAgo = oldestObservation;
        }

        (int24 arithmeticMeanTick,) = OracleLibrary.consult(poolAddress, _secondsAgo);
        uint160 sqrtPriceX96 = TickMath.getSqrtRatioAtTick(arithmeticMeanTick);
        uint256 twapAmountOut =
            OracleLibrary.getQuoteForSqrtRatioX96(sqrtPriceX96, uint128(amountIn), tokenIn, tokenOut);
        uint256 lowerBound = (twapAmountOut * (BPS_BASE - deviation)) / BPS_BASE;
        if (minAmountOut < lowerBound) revert TWAP();
    }

}