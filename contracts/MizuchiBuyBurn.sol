// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@uniswap/v3-periphery/contracts/interfaces/ISwapRouter.sol";
import "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";
import "@uniswap/v3-core/contracts/interfaces/IUniswapV3Factory.sol";
import "./interfaces/INonfungiblePositionManager.sol";
import "./interfaces/IERC20Burnable.sol";
import "./interfaces/IX28.sol";
import "./lib/OracleLibrary.sol";
import "./lib/TickMath.sol";
import "./lib/Time.sol";
import "./lib/constants.sol";

/// @title Mizuchi Buy, Burn & Fuel Contract
contract MizuchiBuyBurn is Ownable2Step {
    using SafeERC20 for IERC20;
    using SafeERC20 for IERC20Burnable;

    // -------------------------- STATE VARIABLES -------------------------- //

    address public immutable MIZUCHI;
    address public immutable MIZUCHIS_HOARD;
    address public immutable MIZUCHI_LP_INJECTOR;
    address public MIZUCHI_PAYOUT_POOL;
    address public X28_MIZUCHI_LP;

    /// @notice Is MZI a 0 token in MZI/X28 pair;
    bool immutable isToken0;

    /// @notice Is the admin function of changing daily allocation percentage renounced.
    bool public allocationChangeRenounced;

    /// @notice Basis point incentive fee paid out for calling Buy & Burn function.
    uint16 public incentiveFeeBPS = 30;

    /// @notice Daily allocation percentage in basis points applied to X28 balance after day 8 of the protocol.
    uint16 public dailyAllocationBPS = 16_00;

    /// @notice The end timestamp of the last burned interval.
    uint32 public lastBurnedIntervalEnd;

    /// @notice Timestamp of the last snapshot.
    uint32 public lastSnapshotT;

    /// @notice Time used for TWAP calculation
    uint32 public secondsAgo = 5 * 60;

    /// @notice Allowed deviation of the minAmountOut from historical price.
    uint32 public deviation = 1000;

    /// @notice Maximum amount of X28 to be swapped and then burned in a single call.
    uint248 capPerSwap = type(uint248).max;

    /// @notice X28 balance during last snapshot.
    uint256 public lastX28Balance;

    /// @notice Token ID of the X28/MZI pair ownership NFT.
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
    error PriceDeviation();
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
        lastBurnedIntervalEnd = DAY_TWO_START - 1;
        isToken0 = MIZUCHI < X28;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    /// @notice Swaps X28 to MZI, sends X28 to Mizuchi Injector, sends MZI to Mizuchi's Hoard, and burns the rest.
    /// @param minAmountOutMzi Minimum amount of MZI tokens to receive from X28 -> MZI swap.
    /// @param deadline Deadline in seconds to perform a swap.
    function buyAndBurn(uint256 minAmountOutMzi, uint256 deadline) external onlyEOA {
        (uint256 allocation, uint32 currentIntervalEnd) = _getAndUpdateStateIfNeeded(Time.blockTs());

        if (allocation == 0) revert NoAllocation();
        if (allocation > capPerSwap) allocation = capPerSwap;

        lastBurnedIntervalEnd = currentIntervalEnd;
        uint256 incentive = _calculateBPS(allocation, incentiveFeeBPS);
        uint256 injectionAllocation = _calculateBPS(allocation, LP_INJECTION_ALOCATION);

        uint256 x28SwapAmount = allocation - incentive - injectionAllocation;
        uint256 mziAmount = _swapX28ForMzi(x28SwapAmount, minAmountOutMzi, deadline);
        uint256 hoardAllocation = _calculateBPS(mziAmount, HOARD_ALOCATION);
        uint256 rewardAllocation = _calculateBPS(mziAmount, REWARD_ALOCATION);

        IERC20Burnable mzi = IERC20Burnable(MIZUCHI);
        IERC20 x28 = IERC20(X28);

        mzi.safeTransfer(MIZUCHIS_HOARD, hoardAllocation);
        mzi.safeTransfer(MIZUCHI_PAYOUT_POOL, rewardAllocation);
        mzi.burn(mziAmount - hoardAllocation - rewardAllocation);

        x28.safeTransfer(MIZUCHI_LP_INJECTOR, injectionAllocation);
        x28.safeTransfer(msg.sender, incentive);

        emit BuyAndBurn();
    }

    /// @notice Burns all MZI tokens held by the contract.
    function burnMzi() public {
        IERC20Burnable mzi = IERC20Burnable(MIZUCHI);
        uint256 balance = mzi.balanceOf(address(this));
        mzi.burn(balance);
    }

    /// @notice Collects fees from the LP pool, send MZI tokens to Mizuchi's Hoard.
    function collectFees() external {
        (uint256 amount0, uint256 amount1) = _collectFees();

        uint256 mziAmount = amount0;
        uint256 x28Amount = amount1;

        if (!isToken0) {
            x28Amount = amount0;
            mziAmount = amount1;
        }

        IERC20(MIZUCHI).safeTransfer(MIZUCHIS_HOARD, mziAmount);
        emit FeesCollected(x28Amount, mziAmount);
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Sets the percentage value of the X28 tokens daily allocation for Buy & Burn.
    /// @param bps Percentage in basis points, applied to X28 balance of the contract.
    /// @dev Unavailable after renouncing functions.
    function setDailyAllocation(uint16 bps) external onlyOwner {
        if (allocationChangeRenounced) revert Prohibited();
        if (bps < 3_00 || bps > 20_00) revert Prohibited();
        dailyAllocationBPS = bps;
    }

    /// @notice Renounces the ability of the contract owner to change daily allocation percentage.
    function renounceAllocationChange() external onlyOwner {
        allocationChangeRenounced = true;
    }

    /// @notice Sets a new incentive fee basis points.
    /// @param bps Incentive fee in basis points (1% = 100 bps).
    function setIncentiveFee(uint16 bps) external onlyOwner {
        if (bps < 30 || bps > 10_00) revert Prohibited();
        incentiveFeeBPS = bps;
    }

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

    /// @notice Deploys the MZI/X28 LP.
    /// @dev Can only be called by Mizuchi contract.
    function deployLP(uint256 initialLiquidityAmount, uint256 mziMinAmount, uint256 x28MinAmount, uint256 deadline) external onlyToken returns (address) {
        address token0 = MIZUCHI;
        address token1 = X28;
        uint256 amount0Min = mziMinAmount;
        uint256 amount1Min = x28MinAmount;
        if (!isToken0) {
            token0 = X28;
            token1 = MIZUCHI;
            amount0Min = x28MinAmount;
            amount1Min = mziMinAmount;
        }
        _createPool(token0, token1);
        _mintInitialPosition(token0, token1, initialLiquidityAmount, amount0Min, amount1Min, deadline);
        return X28_MIZUCHI_LP;
    }

    /// @notice Sets Mizuchi Payout Pool address.
    /// @dev Can only be called by Mizuchi contract.
    function setProtocolAddresses(address _mizuchiPayoutPool) external onlyToken {
        MIZUCHI_PAYOUT_POOL =  _mizuchiPayoutPool;
    }

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    function calculateCurrentInterval(uint32 currentTime, uint256 currentBalance) public view returns (uint256 currentAllocation, uint32 currentIntervalEnd, uint256 previousUtilization) {
        if (lastBurnedIntervalEnd >= currentTime) return (0, lastBurnedIntervalEnd, 0);
        uint32 start = lastBurnedIntervalEnd + 1;
        uint32 elapsed = currentTime - start;
        uint32 missedIntervals = elapsed / INTERVAL_TIME + 1;
        uint32 currentDay = Time.dayCountByT(currentTime);
        uint32 dayOfLastInterval = Time.dayCountByT(lastBurnedIntervalEnd);
        currentIntervalEnd = lastBurnedIntervalEnd + missedIntervals * INTERVAL_TIME;

        if (currentDay == dayOfLastInterval) {
            uint256 dailyAllocation = getDailyAllocation(currentBalance, currentTime);
            uint128 amountPerInterval = uint128(dailyAllocation / INTERVALS_PER_DAY);
            currentAllocation = amountPerInterval * missedIntervals;
        } else {
            uint32 processingDay = dayOfLastInterval;
            uint32 _lastBurnedIntervalEndT = lastBurnedIntervalEnd;
            uint32 dayEnd = _getDayEnd(_lastBurnedIntervalEndT);

            while (currentDay >= processingDay) {
                bool isCurrentDay = currentDay == processingDay;
                uint32 end = currentTime < dayEnd ? currentTime : dayEnd;
                uint32 accumulatedIntervalsForTheDay = (end - _lastBurnedIntervalEndT) / INTERVAL_TIME;
                if (isCurrentDay) {
                    accumulatedIntervalsForTheDay++;
                    previousUtilization = currentAllocation;
                }    

                uint256 availableBalance = processingDay == dayOfLastInterval
                    ? lastX28Balance
                    : currentBalance > currentAllocation ? currentBalance - currentAllocation : 0;

                uint256 dailyAllocation = getDailyAllocation(availableBalance, end);
                uint128 amountPerInterval = uint128(dailyAllocation / INTERVALS_PER_DAY);
                currentAllocation += amountPerInterval * accumulatedIntervalsForTheDay;

                _lastBurnedIntervalEndT = dayEnd;
                dayEnd = _getDayEnd(_lastBurnedIntervalEndT + INTERVAL_TIME);
                processingDay++;
            }
        }
        return (currentAllocation, currentIntervalEnd, previousUtilization);
    }

    /// @notice Returns Buy, Burn & Fuel daily allocation based on balance and time.
    /// @param amount Balance of the Buy, Burn & Fuel contract.
    /// @param targetTime Time for which to calculate allocation.
    /// @return Daily allocation. 
    function getDailyAllocation(uint256 amount, uint32 targetTime) public view returns (uint256) {
        uint256 daysSinceStart = _daysSince(DAY_TWO_START, targetTime);
        uint16 allocationBPS = daysSinceStart > 6 ? dailyAllocationBPS : STARTING_ALOCATION;
        return _calculateBPS(amount, allocationBPS);
    }

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //

    function _getAndUpdateStateIfNeeded(uint32 currentTime) internal returns (uint256 intervalAllocation, uint32 currentIntervalEnd) {
        if (currentTime < DAY_TWO_START) revert ProtocolInactive();
        if (lastSnapshotT + 24 hours > currentTime) {
            (uint256 currentAllocation, uint32 _currentIntervalEnd, ) = calculateCurrentInterval(currentTime, lastX28Balance);
            return (currentAllocation, _currentIntervalEnd);
        } else {
            uint32 timeElapsed = currentTime - DAY_TWO_START;
            uint32 snapshots = timeElapsed / 24 hours;
            uint256 currentBalance = IERC20(X28).balanceOf(address(this));
            (uint256 currentAllocation, uint32 _currentIntervalEnd, uint256 previousUtilization) = calculateCurrentInterval(currentTime, currentBalance);
            lastX28Balance = previousUtilization >= currentBalance ? 0 : currentBalance - previousUtilization;
            lastSnapshotT = DAY_TWO_START + (snapshots * 24 hours);
            return (currentAllocation, _currentIntervalEnd);
        }
    }

    function _getDayEnd(uint32 t) internal pure returns (uint32) {
        uint32 adjustedTime = t - 17 hours;
        uint32 daysSinceEpoch = adjustedTime / 86400;
        return (daysSinceEpoch + 1) * 86400 + 17 hours - 1;
    }

    function _daysSince(uint32 since, uint32 from) internal pure returns (uint32 daysPassed) {
        assembly {
            daysPassed := div(sub(from, since), 86400)
        }
    }

    function _calculateBPS(uint256 amount, uint16 bps) internal pure returns (uint256) {
        return amount * bps / BPS_BASE;
    }

    function _createPool(address token0, address token1) internal {
        address poolAddress = INonfungiblePositionManager(UNISWAP_POS_MANAGER).createAndInitializePoolIfNecessary(token0, token1, POOL_FEE_1PERCENT, INITIAL_SQRT_PRICE);
        IUniswapV3Pool pool = IUniswapV3Pool(poolAddress);

        (uint160 sqrtPriceX96,,,,,,) = pool.slot0();
        if (sqrtPriceX96 != INITIAL_SQRT_PRICE) revert PriceDeviation();

        X28_MIZUCHI_LP = poolAddress;
        pool.increaseObservationCardinalityNext(uint16(100));
    }

    function _mintInitialPosition(address token0, address token1, uint256 initialLiquidityAmount, uint256 amount0Min, uint256 amount1Min, uint256 deadline)
        private
    {
        IERC20(X28).safeIncreaseAllowance(UNISWAP_POS_MANAGER, initialLiquidityAmount);
        IERC20(MIZUCHI).safeIncreaseAllowance(UNISWAP_POS_MANAGER, initialLiquidityAmount);
        INonfungiblePositionManager manager = INonfungiblePositionManager(UNISWAP_POS_MANAGER);

        INonfungiblePositionManager.MintParams memory params = INonfungiblePositionManager.MintParams({
            token0: token0,
            token1: token1,
            fee: POOL_FEE_1PERCENT,
            tickLower: MIN_TICK,
            tickUpper: MAX_TICK,
            amount0Desired: initialLiquidityAmount,
            amount1Desired: initialLiquidityAmount,
            amount0Min: amount0Min,
            amount1Min: amount1Min,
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

    function _swapX28ForMzi(uint256 amountIn, uint256 minAmountOut, uint256 deadline) private returns (uint256) {
        _twapCheck(X28, MIZUCHI, amountIn, minAmountOut);
        ISwapRouter.ExactInputSingleParams memory params = ISwapRouter.ExactInputSingleParams({
            tokenIn: X28,
            tokenOut: MIZUCHI,
            fee: POOL_FEE_1PERCENT,
            recipient: address(this),
            deadline: deadline,
            amountIn: amountIn,
            amountOutMinimum: minAmountOut,
            sqrtPriceLimitX96: 0
        });
        IERC20(X28).safeIncreaseAllowance(UNISWAP_V3_ROUTER, amountIn);
        return ISwapRouter(UNISWAP_V3_ROUTER).exactInputSingle(params);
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
}
