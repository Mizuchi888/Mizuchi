// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@uniswap/v3-periphery/contracts/interfaces/INonfungiblePositionManager.sol";
import "@uniswap/v3-periphery/contracts/interfaces/ISwapRouter.sol";
import "./interfaces/IERC20Burnable.sol";
import "./interfaces/ITITANX.sol";
import "./lib/OracleLibrary.sol";
import "./lib/TickMath.sol";
import "./lib/constants.sol";

/// @title Mizuchi LP Injector Contract
contract MizuchiInjector is Ownable2Step {
    using SafeERC20 for IERC20;

    // -------------------------- STATE VARIABLES -------------------------- //

    address public immutable MIZUCHI;
    address public X28_MIZUCHI_LP;
    address public TITANX_MIZUCHI_LP;

    /// @notice Is MZI a 0 token in MZI/TITANX pair;
    bool immutable isToken0;

    /// @notice Is the admin function of changing cap per call limit renounced.
    bool public capChangeRenounced;

    /// @notice Basis point incentive fee paid out for calling Inject function.
    uint16 public incentiveFeeBPS = 30;

    /// @notice Cooldown interval for injection calls in seconds.
    uint32 public interval = 1 days;

    /// @notice Cooldown interval for burn calls in seconds.
    uint32 public burnInterval = 30 days;

    /// @notice Time used for TWAP calculation
    uint32 public secondsAgo = 5 * 60;

    /// @notice Allowed deviation of the minAmountOut from historical price in X28 -> MZI.
    uint32 public mziDeviation = 1000;

    /// @notice Allowed deviation of the minAmountOut from historical price in X28 -> TITANX.
    uint32 public titanXDeviation = 1000;

    /// @notice Timestamp of the last performed injection.
    uint256 public lastInjection;

    /// @notice Timestamp of the last performed burn.
    uint256 public lastBurn;

    /// @notice Maximum amount of X28 to be swapped and then injected in a single call.
    uint256 public capPerCall = 1_000_000 ether;

    /// @notice Token ID of the TITNAX/MZI pair ownership NFT.
    uint256 public LP_ID;

    // ------------------------------- EVENTS ------------------------------ //

    event Injection();
    event FeesCollected(uint256 titanXAmount, uint256 mziAmount);

    // ------------------------------- ERRORS ------------------------------ //

    error Cooldown();
    error Prohibited();
    error ZeroInput();
    error ZeroAddress();
    error InsufficientBalance();
    error InjectorInactive();
    error TWAP();

    // ------------------------------ MODIFIERS ---------------------------- //

    modifier onlyEOA() {
        if (address(msg.sender).code.length != 0 || msg.sender != tx.origin) revert Prohibited();
        _;
    }

    // ----------------------------- CONSTRUCTOR --------------------------- //
    
    constructor(address _owner, address _mizuchi) Ownable(_owner) {
        if (_mizuchi == address(0)) revert ZeroAddress();
        MIZUCHI = _mizuchi;
        isToken0 = MIZUCHI < TITANX;
        lastBurn = block.timestamp;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    /// @notice Uses X28 balance to add to the MZI/TITANX pair.
    /// @param minAmountOutMzi Minimum amount of MZI tokens to receive from X28/MZI swap (in WEI).
    /// @param minAmountOutMzi Minimum amount of MZI tokens to receive from X28/MZI swap (in WEI).
    /// @param amountDesiredMzi Minimum amount of MZI tokens to add to the MZI/TITANX pair (in WEI).
    /// @param amountDesiredTitanX Minimum amount of TITANX tokens to add to the MZI/TITANX pair (in WEI).
    /// @param deadline Deadline to perform the transaction (in seconds).
    function inject(uint256 minAmountOutMzi, uint256 minAmountOutTitanX, uint256 amountDesiredMzi, uint256 amountDesiredTitanX, uint256 deadline) external onlyEOA {
        if (TITANX_MIZUCHI_LP == address(0)) revert InjectorInactive();
        if (lastInjection + interval > block.timestamp) revert Cooldown();
        lastInjection = block.timestamp;

        uint256 balance = IERC20(X28).balanceOf(address(this));
        uint256 x28Amount = balance > capPerCall ? capPerCall : balance;
        if (x28Amount > 0) {
            x28Amount = _processIncentiveFee(x28Amount);

            uint256 x28toMziAmount = x28Amount / 2;
            uint256 x28toTitanXAmount = x28Amount - x28toMziAmount;

            _swapX28ForMzi(x28toMziAmount, minAmountOutMzi, deadline);
            _swapX28ForTitanX(x28toTitanXAmount, minAmountOutTitanX, deadline);
        }

        _addToLp(amountDesiredMzi, amountDesiredTitanX, deadline);
    }

    /// @notice Collects fees from the TitanX/Mizuchi LP pool.
    function collectFees() external {
        (uint256 amount0, uint256 amount1) = _collectFees();

        uint256 mziAmount = amount0;
        uint256 titanXAmount = amount1;

        if (!isToken0) {
            titanXAmount = amount0;
            mziAmount = amount1;
        }

        emit FeesCollected(titanXAmount, mziAmount);
    }

    /// @notice Burns any unused tokens from injections.
    function burn() external {
        if (lastBurn + burnInterval > block.timestamp) revert Cooldown();
        IERC20Burnable mzi = IERC20Burnable(MIZUCHI);
        ITITANX titanX = ITITANX(TITANX);
        uint256 mziBalance = mzi.balanceOf(address(this));
        uint256 titanXBalance = titanX.balanceOf(address(this));
        if (mziBalance > 0) mzi.burn(mziBalance);
        if (titanXBalance > 0) titanX.userBurnTokens(titanXBalance);
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Enables Mizuchi Injector and sets required addresses.
    /// @param x28MizuchiLp Address of the X28/MZI pair.
    /// @param titanXMizuchiLp Address of the TITANX/MZI pair.
    /// @param lpTokenId Token ID of the Uniswap V3 TitanX/MZI pair NFT.
    function enableInjector(address x28MizuchiLp, address titanXMizuchiLp, uint256 lpTokenId) external onlyOwner {
        if (X28_MIZUCHI_LP != address(0)) revert Prohibited();
        if (x28MizuchiLp == address(0)) revert ZeroAddress();
        if (titanXMizuchiLp == address(0)) revert ZeroAddress();
        if (lpTokenId == 0) revert ZeroInput();

        X28_MIZUCHI_LP = x28MizuchiLp;
        TITANX_MIZUCHI_LP = titanXMizuchiLp;
        LP_ID = lpTokenId;
        
        INonfungiblePositionManager manager = INonfungiblePositionManager(UNISWAP_POS_MANAGER);
        address currentOwner = manager.ownerOf(lpTokenId);
        manager.transferFrom(currentOwner, address(this), lpTokenId);
    }

    /// @notice Sets the cap per call limit applied to X28 balance.
    /// @param limit Max amount of X28 tokens to be used in a single injection (in WEI).
    /// @dev Unavailable after renouncing functions.
    function setCapPerCall(uint256 limit) external onlyOwner {
        if (capChangeRenounced) revert Prohibited();
        capPerCall = limit;
    }

    /// @notice Renounces the ability of the contract owner to change cap per call limit.
    function renounceCapChange() external onlyOwner {
        capChangeRenounced = true;
    }

    /// @notice Sets a new cooldown interval for injection calls.
    /// @param limit Cooldown interval in seconds.
    function setInterval(uint32 limit) external onlyOwner {
        if (limit == 0) revert Prohibited();
        interval = limit;
    }

    /// @notice Sets a new cooldown interval for burn calls.
    /// @param limit Cooldown interval in seconds.
    function setBurnInterval(uint32 limit) external onlyOwner {
        if (limit == 0) revert Prohibited();
        burnInterval = limit;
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
        secondsAgo = limit;
    }

    /// @notice Sets the allowed price deviation for TWAP check in X28 -> MZI swap.
    /// @param limit The allowed deviation in basis points (e.g., 500 = 5%).
    function setMziDeviation(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
        if (limit > BPS_BASE) revert Prohibited();
        mziDeviation = limit;
    }

    /// @notice Sets the allowed price deviation for TWAP check in X28 -> TITANX swap.
    /// @param limit The allowed deviation in basis points (e.g., 500 = 5%).
    function setTitanXDeviation(uint32 limit) external onlyOwner {
        if (limit == 0) revert ZeroInput();
        if (limit > BPS_BASE) revert Prohibited();
        titanXDeviation = limit;
    }

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    function getInjectionParams() external view returns (uint256 x28Amount, uint256 titanXBalance, uint256 mziBalance, uint256 nextInjection) {
        uint256 x28balance = IERC20(X28).balanceOf(address(this));
        titanXBalance = IERC20(TITANX).balanceOf(address(this));
        mziBalance = IERC20(MIZUCHI).balanceOf(address(this));
        x28Amount = x28balance > capPerCall ? capPerCall : x28balance;
        nextInjection = lastInjection + interval;
    }

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //

    function _processIncentiveFee(uint256 amount) internal returns (uint256) {
        uint256 incentive = amount * incentiveFeeBPS / BPS_BASE;
        IERC20(X28).safeTransfer(msg.sender, incentive);
        return amount - incentive;
    }

    function _addToLp(uint256 amountDesiredMzi, uint256 amountDesiredTitanX, uint256 deadline) internal {    
        INonfungiblePositionManager positionManager = INonfungiblePositionManager(UNISWAP_POS_MANAGER);
        IERC20 mzi = IERC20(MIZUCHI);
        IERC20 titanX = IERC20(TITANX);

        uint256 mziBalance = mzi.balanceOf(address(this));
        uint256 titanXBalance = titanX.balanceOf(address(this));
        if (mziBalance == 0 || titanXBalance == 0) revert InsufficientBalance();
        mzi.safeIncreaseAllowance(address(positionManager), mziBalance);
        titanX.safeIncreaseAllowance(address(positionManager), titanXBalance);

        uint256 token0Amount = mziBalance;
        uint256 token1Amount = titanXBalance;
        uint256 amount0Desired = amountDesiredMzi;
        uint256 amount1Desired = amountDesiredTitanX;
        if (!isToken0) {
            token0Amount = titanXBalance;
            token1Amount = mziBalance;
            amount0Desired = amountDesiredTitanX;
            amount1Desired = amountDesiredMzi;
        }

        INonfungiblePositionManager.IncreaseLiquidityParams memory params = INonfungiblePositionManager.IncreaseLiquidityParams({
            tokenId: LP_ID,
            amount0Desired: token0Amount,
            amount1Desired: token1Amount,
            amount0Min: amount0Desired,
            amount1Min: amount1Desired,
            deadline: deadline
        });

        positionManager.increaseLiquidity(params);
    }


    function _collectFees() private returns (uint256 amount0, uint256 amount1) {
        INonfungiblePositionManager manager = INonfungiblePositionManager(UNISWAP_POS_MANAGER);

        INonfungiblePositionManager.CollectParams memory params =
            INonfungiblePositionManager.CollectParams(LP_ID, address(this), type(uint128).max, type(uint128).max);

        (amount0, amount1) = manager.collect(params);
    }

    function _swapX28ForTitanX(uint256 amountIn, uint256 minAmountOut, uint256 deadline) internal {
        _twapCheck(X28, TITANX, amountIn, minAmountOut, TITANX_X28_POOL, titanXDeviation);
        ISwapRouter.ExactInputSingleParams memory params = ISwapRouter.ExactInputSingleParams({
            tokenIn: X28,
            tokenOut: TITANX,
            fee: POOL_FEE_1PERCENT,
            recipient: address(this),
            deadline: deadline,
            amountIn: amountIn,
            amountOutMinimum: minAmountOut,
            sqrtPriceLimitX96: 0
        });
        IERC20(X28).safeIncreaseAllowance(UNISWAP_V3_ROUTER, amountIn);
        ISwapRouter(UNISWAP_V3_ROUTER).exactInputSingle(params);
    }

    function _swapX28ForMzi(uint256 amountIn, uint256 minAmountOut, uint256 deadline) internal {
        _twapCheck(X28, MIZUCHI, amountIn, minAmountOut, X28_MIZUCHI_LP, mziDeviation);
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
        ISwapRouter(UNISWAP_V3_ROUTER).exactInputSingle(params);
    }

    function _twapCheck(address tokenIn, address tokenOut, uint256 amountIn, uint256 minAmountOut, address poolAddress, uint32 deviation) internal view {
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
