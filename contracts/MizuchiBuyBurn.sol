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
import "./lib/Math.sol";
import "./lib/constants.sol";

import "hardhat/console.sol";

/// @title Mizuchi Buy, Burn & Recycle Contract
contract MizuchiBuyBurn is Ownable2Step, ERC721Holder {
    using SafeERC20 for IERC20;
    using SafeERC20 for IERC20Burnable;

    // -------------------------- STATE VARIABLES -------------------------- //

    struct Interval {
        uint128 amountAllocated;
        uint128 amountBurned;
    }

    /// @notice Timestamp of the last burn call
    uint32 public lastBurnedIntervalStartTimestamp;

    /// @notice Total amount of Volt tokens burnt
    uint256 public totalMziBurned;

    /// @notice The last burned interval
    uint256 public lastBurnedInterval;

    /// @notice Maximum amount of X28 to be swapped and then burned
    // uint128 capPerSwap = 200_000_000;
    uint128 capPerSwap = type(uint128).max;

    /// @notice Mapping from interval number to Interval struct
    mapping(uint32 interval => Interval) public intervals;

    /// @notice Last interval number
    uint32 public lastIntervalNumber;

    /// @notice Total TitanX tokens distributed
    uint256 public totalTitanXDistributed;

    /// @notice That last snapshot timestamp
    uint32 lastSnapshot;

    /// @notice Time used for TWAP calculation
    uint32 public secondsAgo = 5 * 60;

    /// @notice Allowed deviation of the minAmountOut from historical price.
    uint32 public deviation = 1000;

    uint256 incentiveFeeBPS = 0.5e18;
    uint256 dailyAllocationPercentage = 0.15e18;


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

    modifier originCheck() {
        if (address(msg.sender).code.length != 0 || msg.sender != tx.origin) revert Prohibited();
        _;
    }

    modifier onlyToken() {
        if (msg.sender != MIZUCHI) revert Unauthorized();
        _;
    }

    modifier intervalUpdate() {
        _intervalUpdate();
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
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    function buyAndBurn(uint256 minAmountOutMzi, uint256 deadline) external intervalUpdate originCheck {
        Interval storage currentInterval = intervals[lastIntervalNumber];
        console.log("lastIntervalNumber: ", lastIntervalNumber);
        console.log("currentInterval.amountBurned: ", currentInterval.amountBurned);
        console.log("currentInterval.amountAllocated: ", currentInterval.amountAllocated);
        if (currentInterval.amountAllocated == 0) revert NoAllocation();
        if (currentInterval.amountBurned != 0) revert IntervalAlreadyBurned();

        if (currentInterval.amountAllocated > capPerSwap) currentInterval.amountAllocated = capPerSwap;

        currentInterval.amountBurned = currentInterval.amountAllocated;

        uint256 incentive = wmul(currentInterval.amountAllocated, incentiveFeeBPS);
        uint256 injectionAllocation = wmul(currentInterval.amountAllocated, uint256(0.08e18));

        uint256 x28SwapAmount = currentInterval.amountAllocated - incentive - injectionAllocation;
        uint256 mziAmount = _swapX28ForMzi(x28SwapAmount, minAmountOutMzi, deadline);

        IERC20(TITANX).safeTransfer(MIZUCHIS_HOARD, wmul(mziAmount, uint256(0.5e18))); /// change to MZI
        // burnMzi();

        IERC20(X28).safeTransfer(msg.sender, incentive);

        lastBurnedInterval = lastIntervalNumber;

        emit BuyAndBurn();
    }

    function burnMzi() public {
        IERC20Burnable mzi = IERC20Burnable(TITANX); /// change to MZI
        uint256 balance = mzi.balanceOf(address(this));

        totalMziBurned += balance;
        mzi.burn(balance);
    }

    function _intervalUpdate() private {
        if (Time.blockTs() < PROTOCOL_START) revert ProtocolInactive();

        if (lastSnapshot == 0) _updateSnapshot(0);

        (
            uint32 _lastInterval,
            uint128 _amountAllocated,
            uint16 _missedIntervals,
            uint32 _lastIntervalStartTimestamp,
            uint256 beforeCurrentDay,
            bool updated
        ) = getCurrentInterval();

        
        console.log("_lastInterval: ", _lastInterval);
        console.log("_amountAllocated: ", _amountAllocated);
        console.log("_missedIntervals: ", _missedIntervals);
        console.log("_lastIntervalStartTimestamp: ", _lastIntervalStartTimestamp);
        console.log("beforeCurrentDay: ", beforeCurrentDay);
        console.log("updated: ", updated);
        _updateSnapshot(beforeCurrentDay);
        if (updated) {
            lastBurnedIntervalStartTimestamp = _lastIntervalStartTimestamp + (uint32(_missedIntervals) * INTERVAL_TIME);
            intervals[_lastInterval] = Interval({amountAllocated: _amountAllocated, amountBurned: 0});
            lastIntervalNumber = _lastInterval;
        }
    }

    function _updateSnapshot(uint256 deltaAmount) internal {
        if (Time.blockTs() < PROTOCOL_START || lastSnapshot + 24 hours > Time.blockTs()) return;

        uint32 timeElapsed = Time.blockTs() - PROTOCOL_START;

        uint32 snapshots = timeElapsed / 24 hours;

        uint256 balance = IERC20(X28).balanceOf(address(this));

        totalTitanXDistributed = deltaAmount > balance ? 0 : balance - deltaAmount;
        lastSnapshot = PROTOCOL_START + (snapshots * 24 hours);
        console.log("lastSnapshot: ", lastSnapshot);
        console.log("totalTitanXDistributed: ", totalTitanXDistributed);
    }

    function getCurrentInterval()
        public
        view
        returns (
            uint32 _lastInterval,
            uint128 _amountAllocated,
            uint16 _missedIntervals,
            uint32 _lastIntervalStartTimestamp,
            uint256 beforeCurrday,
            bool updated
        )
    {
        uint32 startPoint = lastBurnedIntervalStartTimestamp == 0 ? PROTOCOL_START : lastBurnedIntervalStartTimestamp;
        console.log("lastBurnedIntervalStartTimestamp: ", lastBurnedIntervalStartTimestamp);
        console.log("startPoint: ", startPoint);
        uint32 timeElapseSinceLastBurn = Time.blockTs() - startPoint;
        console.log("timeElapseSinceLastBurn: ", timeElapseSinceLastBurn);

        if (lastBurnedIntervalStartTimestamp == 0 || timeElapseSinceLastBurn > INTERVAL_TIME) {
            // console.log("We have fired");
            (_lastInterval, _amountAllocated, _missedIntervals, beforeCurrday) =
                _calculateIntervals(timeElapseSinceLastBurn);
            _lastIntervalStartTimestamp = startPoint;
            _missedIntervals += timeElapseSinceLastBurn > INTERVAL_TIME && lastBurnedIntervalStartTimestamp != 0 ? 1 : 0;
            updated = true;
        }
    }

    function getDailyTitanXAllocation(uint32 t) public view returns (uint256 dailyWadAllocation) {
        uint256 daysSinceStart = daysSince(PROTOCOL_START, t);

        dailyWadAllocation = daysSinceStart > 6 ? dailyAllocationPercentage : STARTING_ALOCATION;
    }

    function daysSince(uint32 since, uint32 from) public pure returns (uint32 daysPassed) {
        assembly {
            daysPassed := div(sub(from, since), 86400)
        }
    }

    ///@notice Gets the the day count from a timestamp
    function dayCountByT(uint32 t) internal pure returns (uint32 dayCount) {
        assembly {
            let adjustedTime := sub(t, 61200)
            dayCount := div(adjustedTime, 86400)
        }
    }

    function getDayEnd(uint32 t) public pure returns (uint32) {
        uint32 adjustedTime = t - 14 hours;
        uint32 daysSinceEpoch = adjustedTime / 86400;
        uint32 nextDayStartTime = (daysSinceEpoch + 1) * 86400 + 14 hours;
        return nextDayStartTime;
    }

    function _calculateIntervals(uint256 timeElapsedSince)
        internal
        view
        returns (
            uint32 _lastIntervalNumber,
            uint128 _totalAmountForInterval,
            uint16 missedIntervals,
            uint256 beforeCurrDay
        )
    {
        missedIntervals = _calculateMissedIntervals(timeElapsedSince);
        console.log("missedIntervals: ", missedIntervals);
        _lastIntervalNumber = lastIntervalNumber + missedIntervals + 1;

        uint32 currentDay = Time.dayCountByT(uint32(block.timestamp));
        console.log("currentDay: ", currentDay);
        uint32 dayOfLastInterval =
            lastBurnedIntervalStartTimestamp == 0 ? currentDay : Time.dayCountByT(lastBurnedIntervalStartTimestamp);
        console.log("dayOfLastInterval: ", dayOfLastInterval);

        if (currentDay == dayOfLastInterval) {
            uint256 dailyAllocation = wmul(totalTitanXDistributed, getDailyTitanXAllocation(Time.blockTs()));

            uint128 _amountPerInterval = uint128(dailyAllocation / INTERVALS_PER_DAY);

            uint128 additionalAmount = _amountPerInterval * missedIntervals;

            _totalAmountForInterval = additionalAmount + _amountPerInterval;
        } else {
            uint32 _lastBurnedIntervalStartTimestamp = lastBurnedIntervalStartTimestamp;
            console.log("_lastBurnedIntervalStartTimestamp: ", _lastBurnedIntervalStartTimestamp);
            uint32 theEndOfTheDay = getDayEnd(_lastBurnedIntervalStartTimestamp);

            uint256 alreadyAllocated;

            uint256 balanceOf = IERC20(X28).balanceOf(address(this));
            console.log("balanceOf: ", balanceOf);
            while (currentDay >= dayOfLastInterval) {
                uint32 end = uint32(Time.blockTs() < theEndOfTheDay ? Time.blockTs() : theEndOfTheDay - 1);
                console.log("end: ", end);

                uint32 accumulatedIntervalsForTheDay = (end - _lastBurnedIntervalStartTimestamp) / INTERVAL_TIME;
                console.log("accumulatedIntervalsForTheDay: ", accumulatedIntervalsForTheDay);
                uint256 diff = balanceOf > alreadyAllocated ? balanceOf - alreadyAllocated : 0;

                //@note - If the day we are looping over the same day as the last interval's use the cached allocation, otherwise use the current balance
                uint256 forAllocation = Time.dayCountByT(lastBurnedIntervalStartTimestamp) == dayOfLastInterval
                    ? totalTitanXDistributed
                    : balanceOf >= alreadyAllocated + wmul(diff, getDailyTitanXAllocation(end)) ? diff : 0;

                uint256 dailyAllocation = wmul(forAllocation, getDailyTitanXAllocation(end));

                uint128 _amountPerInterval = uint128(dailyAllocation / INTERVALS_PER_DAY);

                _totalAmountForInterval += _amountPerInterval * accumulatedIntervalsForTheDay;

                ///@notice ->  minus 15 minutes since, at the end of the day the new epoch with new allocation
                _lastBurnedIntervalStartTimestamp = theEndOfTheDay - INTERVAL_TIME;

                ///@notice ->  plus 15 minutes to flip into the next day
                theEndOfTheDay = getDayEnd(_lastBurnedIntervalStartTimestamp + INTERVAL_TIME);

                if (dayOfLastInterval == currentDay) beforeCurrDay = alreadyAllocated;

                alreadyAllocated += dayOfLastInterval == currentDay
                    ? _amountPerInterval * accumulatedIntervalsForTheDay
                    : dailyAllocation;

                dayOfLastInterval++;
            }
        }

        Interval memory prevInt = intervals[lastIntervalNumber];

        //@note - If the last interval was only updated, but not burned add its allocation to the next one.
        uint128 additional = prevInt.amountBurned == 0 ? prevInt.amountAllocated : 0;
        uint256 currentBalance = IERC20(X28).balanceOf(address(this));
        if (_totalAmountForInterval + additional > currentBalance) {
            _totalAmountForInterval = uint128(currentBalance);
        } else {
            _totalAmountForInterval += additional;
        }
    }

    function _calculateMissedIntervals(uint256 timeElapsedSince) internal view returns (uint16 _missedIntervals) {
        _missedIntervals = uint16(timeElapsedSince / INTERVAL_TIME);

        if (lastBurnedIntervalStartTimestamp != 0) _missedIntervals--;
    }

    function _swapX28ForMzi(uint256 amountIn, uint256 minAmountOut, uint256 deadline) private returns (uint256) {
        // _twapCheck(X28, MIZUCHI, amountIn, minAmountOut);
        ISwapRouter.ExactInputSingleParams memory params = ISwapRouter.ExactInputSingleParams({
            tokenIn: X28,
            tokenOut: TITANX, /// change to MZI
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
        (address token0, ) = _getPoolConfig();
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
        INonfungiblePositionManager manager = INonfungiblePositionManager(
            UNISWAP_POS_MANAGER
        );
        IERC20(X28).safeIncreaseAllowance(UNISWAP_POS_MANAGER, initialLiquidityAmount);
        IERC20(MIZUCHI).safeIncreaseAllowance(UNISWAP_POS_MANAGER, initialLiquidityAmount);
        address poolAddress = manager.createAndInitializePoolIfNecessary(
            token0,
            token1,
            POOL_FEE_1PERCENT,
            INITIAL_SQRT_PRICE
        );

        X28_MIZUCHI_LP = poolAddress;
        IUniswapV3Pool(poolAddress)
            .increaseObservationCardinalityNext(100);
    }

    function _mintInitialPosition(address token0, address token1, uint256 initialLiquidityAmount, uint256 deadline) private {
        INonfungiblePositionManager manager = INonfungiblePositionManager(
            UNISWAP_POS_MANAGER
        );

        INonfungiblePositionManager.MintParams
            memory params = INonfungiblePositionManager.MintParams({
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

        (uint256 tokenId, , , ) = manager.mint(params);

        LP_ID = tokenId;
    }

    function _collectFees() private returns (uint256 amount0, uint256 amount1) {
        INonfungiblePositionManager manager = INonfungiblePositionManager(
            UNISWAP_POS_MANAGER
        );

        INonfungiblePositionManager.CollectParams
            memory params = INonfungiblePositionManager.CollectParams(
                LP_ID,
                address(this),
                type(uint128).max,
                type(uint128).max
            );

        (amount0, amount1) = manager.collect(params);
    }
}