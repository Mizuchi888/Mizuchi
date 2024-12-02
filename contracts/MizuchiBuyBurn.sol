// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@uniswap/v3-periphery/contracts/interfaces/INonfungiblePositionManager.sol";
import "@uniswap/v3-periphery/contracts/interfaces/ISwapRouter.sol";
import "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";
import "./interfaces/IERC20Burnable.sol";
import "./interfaces/IX28.sol";
import "./lib/OracleLibrary.sol";
import "./lib/TickMath.sol";
import "./lib/Time.sol";
import "./lib/constants.sol";

import "hardhat/console.sol";

/// @title Mizuchi Buy, Burn & Recycle Contract
contract MizuchiBuyBurn is Ownable2Step, ERC721Holder {
    using SafeERC20 for IERC20;
    using SafeERC20 for IERC20Burnable;

    // -------------------------- STATE VARIABLES -------------------------- //


    /// @notice Timestamp of the last burn call
    uint32 public lastBurnedIntervalEnd;

    /// @notice Total amount of Volt tokens burnt
    uint256 public totalMziBurned;

    /// @notice Maximum amount of X28 to be swapped and then burned
    // uint128 capPerSwap = 200_000_000;
    uint248 capPerSwap = type(uint248).max;

    /// @notice Total TitanX tokens distributed
    uint256 public lastX28Balance;

    /// @notice That last snapshot timestamp
    uint32 lastSnapshotT;

    /// @notice Time used for TWAP calculation
    uint32 public secondsAgo = 5 * 60;

    /// @notice Allowed deviation of the minAmountOut from historical price.
    uint32 public deviation = 1000;

    uint16 public incentiveFeeBPS = 30;
    uint16 public dailyAllocationBPS = 16_00;

    address public immutable MIZUCHI;
    address public MIZUCHIS_HOARD;
    address public MIZUCHI_LP_INJECTOR;

    address public X28_MIZUCHI_LP;
    uint256 public LP_ID;

    // ------------------------------- EVENTS ------------------------------ //

    event BuyAndBurn();
    event FeesCollected(uint256 x28Amount, uint256 mziAmount);

    // ------------------------------- ERRORS ------------------------------ //

    error Unauthorized();
    error Prohibited();
    error ZeroInput();
    error ZeroAddress();
    error NoAllocation();
    error ProtocolInactive();
    error IntervalAlreadyBurned();
    error TWAP();

    // ------------------------------ MODIFIERS ---------------------------- //

    modifier onlyEOA() {
        if (address(msg.sender).code.length != 0 || msg.sender != tx.origin) revert Prohibited();
        _;
    }

    modifier onlyToken() {
        if (msg.sender != MIZUCHI) revert Unauthorized();
        _;
    }

    // ----------------------------- CONSTRUCTOR --------------------------- //
    
    constructor(address _owner, address _mizuchi, address _hoard, address _lpInjector) Ownable(_owner) {
        if (_mizuchi == address(0)) revert ZeroAddress();
        if (_hoard == address(0)) revert ZeroAddress();
        if (_lpInjector == address(0)) revert ZeroAddress();
        MIZUCHI = _mizuchi;
        MIZUCHIS_HOARD = _hoard;
        MIZUCHI_LP_INJECTOR = _lpInjector;
        lastBurnedIntervalEnd = PROTOCOL_START - 1;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //


    function getAndUpdateStateIfNeeded(uint32 currentTime) internal returns (uint256 intervalAllocation, uint32 currentIntervalEnd) {
        console.log("CURRENT TIME: ", currentTime);
        if (currentTime < PROTOCOL_START) revert ProtocolInactive();
        if (lastSnapshotT + 24 hours > currentTime) {
            (uint256 currentAllocation, uint32 _currentIntervalEnd, ) = calculateCurrentInterval(currentTime, lastX28Balance);
            return (currentAllocation, _currentIntervalEnd);
        } else {
            uint32 timeElapsed = currentTime - PROTOCOL_START;
            uint32 snapshots = timeElapsed / 24 hours;
            uint256 currentBalance = IERC20(X28).balanceOf(address(this));
            (uint256 currentAllocation, uint32 _currentIntervalEnd, uint256 previousUtilization) = calculateCurrentInterval(currentTime, currentBalance);
            lastX28Balance = previousUtilization >= currentBalance ? 0 : currentBalance - previousUtilization;
            lastSnapshotT = PROTOCOL_START + (snapshots * 24 hours);
            return (currentAllocation, _currentIntervalEnd);
        }
    }

    function buyAndBurn(uint256 minAmountOutMzi, uint256 deadline) external onlyEOA {
        (uint256 allocation, uint32 currentIntervalEnd) = getAndUpdateStateIfNeeded(Time.blockTs());
        console.log("BALANCE: ", IERC20(X28).balanceOf(address(this)));
        console.log("LAST LOGGED: ", lastX28Balance);
        console.log("TOTAL ALLOCATION: ", allocation);
        if (allocation == 0) revert NoAllocation();
        if (allocation > capPerSwap) allocation = capPerSwap;

        lastBurnedIntervalEnd = currentIntervalEnd;
        uint256 incentive = _calculateBPS(allocation, incentiveFeeBPS);
        uint256 injectionAllocation = _calculateBPS(allocation, LP_INJECTION_ALOCATION);

        uint256 x28SwapAmount = allocation - incentive - injectionAllocation;
        uint256 mziAmount = _swapX28ForMzi(x28SwapAmount, minAmountOutMzi, deadline);

        IERC20(TITANX).safeTransfer(MIZUCHIS_HOARD, _calculateBPS(mziAmount, HOARD_ALOCATION));

        /// change to MZI
        // burnMzi();

        IERC20(X28).safeTransfer(MIZUCHI_LP_INJECTOR, injectionAllocation);
        IERC20(X28).safeTransfer(msg.sender, incentive);

        console.log("BALANCE AFTER: ", IERC20(X28).balanceOf(address(this)));
        emit BuyAndBurn();
    }

    function burnMzi() public {
        IERC20Burnable mzi = IERC20Burnable(TITANX);
        /// change to MZI
        uint256 balance = mzi.balanceOf(address(this));

        totalMziBurned += balance;
        mzi.burn(balance);
    }

    function _getDayEnd(uint32 t) internal pure returns (uint32) {
        uint32 adjustedTime = t - 17 hours;
        uint32 daysSinceEpoch = adjustedTime / 86400;
        return (daysSinceEpoch + 1) * 86400 + 17 hours - 1;
    }

    function calculateCurrentInterval(uint32 currentTime, uint256 currentBalance) public view returns (uint256 currentAllocation, uint32 currentIntervalEnd, uint256 previousUtilization) {
        if (lastBurnedIntervalEnd >= currentTime) return (0, lastBurnedIntervalEnd, 0);
        uint32 start = lastBurnedIntervalEnd + 1;
        uint32 elapsed = Time.blockTs() - start;
        uint32 missedIntervals = elapsed / INTERVAL_TIME + 1;
        console.log("MISSED INTERVALS: ", missedIntervals);
        uint32 currentDay = Time.dayCountByT(currentTime);
        console.log("currentDay: ", currentDay);
        uint32 dayOfNextInterval = Time.dayCountByT(start);
        console.log("dayOfNextInterval: ", dayOfNextInterval);
        currentIntervalEnd = lastBurnedIntervalEnd + missedIntervals * INTERVAL_TIME;
        console.log("currentIntervalEnd: ", currentIntervalEnd);

        if (currentDay == dayOfNextInterval) {
            uint256 dailyAllocation = _getDailyAllocation(currentBalance, currentTime);
            uint128 amountPerInterval = uint128(dailyAllocation / INTERVALS_PER_DAY);
            currentAllocation = amountPerInterval * missedIntervals;
        } else {
            uint32 dayOfLastBurnedInterval = dayOfNextInterval;
            uint32 _lastBurnedIntervalEndT = lastBurnedIntervalEnd;
            uint32 dayEnd = _getDayEnd(_lastBurnedIntervalEndT);
            while (currentDay >= dayOfNextInterval) {
                bool isCurrentDay = currentDay == dayOfNextInterval;
                console.log("PROCESSING DAY: ", dayOfNextInterval);
                uint32 end = currentTime < dayEnd ? currentTime : dayEnd;
                uint32 accumulatedIntervalsForTheDay = (end - _lastBurnedIntervalEndT) / INTERVAL_TIME;
                if (isCurrentDay) accumulatedIntervalsForTheDay++;
                console.log("INTERVALS FOR DAY: ", accumulatedIntervalsForTheDay);
                uint256 availableBalance = dayOfNextInterval == dayOfLastBurnedInterval
                    ? lastX28Balance
                    : currentBalance > currentAllocation ? currentBalance - currentAllocation : 0;
                console.log("availableBalance: ", availableBalance);
                if (availableBalance == 0) return (currentAllocation, currentIntervalEnd, previousUtilization);
                uint256 dailyAllocation = _getDailyAllocation(availableBalance, end);
                uint128 amountPerInterval = uint128(dailyAllocation / INTERVALS_PER_DAY);
                console.log("AMOUNT PER INTERVAL: ", amountPerInterval);
                if (isCurrentDay) previousUtilization = currentAllocation;
                currentAllocation += amountPerInterval * accumulatedIntervalsForTheDay;
                console.log("FINAL ALLOCATION: ", currentAllocation);
                _lastBurnedIntervalEndT = dayEnd;
                dayEnd = _getDayEnd(_lastBurnedIntervalEndT + INTERVAL_TIME);
                dayOfNextInterval++;
            }
        }
        return (currentAllocation, currentIntervalEnd, previousUtilization);
    }

    function _getDailyAllocation(uint256 amount, uint32 targetTime) internal view returns (uint256) {
        uint256 daysSinceStart = _daysSince(PROTOCOL_START, targetTime);
        uint16 allocationBPS = daysSinceStart > 6 ? dailyAllocationBPS : STARTING_ALOCATION;
        return _calculateBPS(amount, allocationBPS);
    }

    function _daysSince(uint32 since, uint32 from) internal pure returns (uint32 daysPassed) {
        assembly {
            daysPassed := div(sub(from, since), 86400)
        }
    }

    function _calculateBPS(uint256 amount, uint16 bps) internal pure returns (uint256) {
        return amount * bps / BPS_BASE;
    }

    function _swapX28ForMzi(uint256 amountIn, uint256 minAmountOut, uint256 deadline) private returns (uint256) {
        // _twapCheck(X28, MIZUCHI, amountIn, minAmountOut);
        ISwapRouter.ExactInputSingleParams memory params = ISwapRouter.ExactInputSingleParams({
            tokenIn: X28,
            tokenOut: TITANX,
            /// change to MZI
            fee: POOL_FEE_1PERCENT,
            recipient: address(this),
            deadline: deadline,
            amountIn: amountIn,
            amountOutMinimum: minAmountOut,
            sqrtPriceLimitX96: 0
        });
        IERC20(X28).safeIncreaseAllowance(UNISWAP_V3_ROUTER, amountIn);
        uint256 amountOut = ISwapRouter(UNISWAP_V3_ROUTER).exactInputSingle(params);
        return amountOut;
    }

    function _twapCheck(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut) internal view {
        address poolAddress = X28_MIZUCHI_LP;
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

    function collectFees() external {
        (address token0,) = _getPoolConfig();
        (uint256 amount0, uint256 amount1) = _collectFees();

        uint256 x28Amount;
        uint256 mziAmount;

        if (token0 == X28) {
            x28Amount = amount0;
            mziAmount = amount1;
        } else {
            mziAmount = amount0;
            x28Amount = amount1;
        }

        IERC20(MIZUCHI).safeTransfer(MIZUCHIS_HOARD, mziAmount);
        emit FeesCollected(x28Amount, mziAmount);
    }

    function deployLP(uint256 initialLiquidityAmount, uint256 deadline) external onlyToken {
        (address token0, address token1) = _getPoolConfig();
        _createPool(token0, token1, initialLiquidityAmount);
        _mintInitialPosition(token0, token1, initialLiquidityAmount, deadline);
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Sets the number of seconds to look back for TWAP price calculations.
    /// @param limit The number of seconds to use for TWAP price lookback.
    function setSecondsAgo(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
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

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //

    function _getPoolConfig() internal view returns (address token0, address token1) {
        address mizuchiAddress = MIZUCHI;
        address x28Address = X28;

        token0 = x28Address;
        token1 = mizuchiAddress;
        if (mizuchiAddress < x28Address) {
            token0 = mizuchiAddress;
            token1 = x28Address;
        }
    }

    function _createPool(address token0, address token1, uint256 initialLiquidityAmount) internal onlyToken {
        INonfungiblePositionManager manager = INonfungiblePositionManager(UNISWAP_POS_MANAGER);
        IERC20(X28).safeIncreaseAllowance(UNISWAP_POS_MANAGER, initialLiquidityAmount);
        IERC20(MIZUCHI).safeIncreaseAllowance(UNISWAP_POS_MANAGER, initialLiquidityAmount);
        address poolAddress =
            manager.createAndInitializePoolIfNecessary(token0, token1, POOL_FEE_1PERCENT, INITIAL_SQRT_PRICE);

        X28_MIZUCHI_LP = poolAddress;
        IUniswapV3Pool(poolAddress).increaseObservationCardinalityNext(100);
    }

    function _mintInitialPosition(address token0, address token1, uint256 initialLiquidityAmount, uint256 deadline)
        private
    {
        INonfungiblePositionManager manager = INonfungiblePositionManager(UNISWAP_POS_MANAGER);

        INonfungiblePositionManager.MintParams memory params = INonfungiblePositionManager.MintParams({
            token0: token0,
            token1: token1,
            fee: POOL_FEE_1PERCENT,
            tickLower: MIN_TICK,
            tickUpper: MAX_TICK,
            amount0Desired: initialLiquidityAmount,
            amount1Desired: initialLiquidityAmount,
            amount0Min: initialLiquidityAmount,
            amount1Min: initialLiquidityAmount,
            recipient: address(this),
            deadline: deadline
        });

        (uint256 tokenId,,,) = manager.mint(params);

        LP_ID = tokenId;
    }

    function _collectFees() private returns (uint256 amount0, uint256 amount1) {
        INonfungiblePositionManager manager = INonfungiblePositionManager(UNISWAP_POS_MANAGER);

        INonfungiblePositionManager.CollectParams memory params =
            INonfungiblePositionManager.CollectParams(LP_ID, address(this), type(uint128).max, type(uint128).max);

        (amount0, amount1) = manager.collect(params);
    }
}
