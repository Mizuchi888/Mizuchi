// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@uniswap/v3-periphery/contracts/interfaces/ISwapRouter.sol";
import "./interfaces/IMizuchiHoard.sol";
import "./interfaces/IWETH9.sol";
import "./interfaces/IX28.sol";
import "./lib/OracleLibrary.sol";
import "./lib/TickMath.sol";
import "./lib/Time.sol";
import "./lib/constants.sol";

/// @title Mizuchi Auctions Contract
contract MizuchiAuctions is Ownable2Step {
    using SafeERC20 for IERC20;
    using SafeERC20 for IX28;

    // -------------------------- STATE VARIABLES -------------------------- //

    struct DayInfo {
        uint128 allocation;
        uint128 totalDeposited;
    }

    address public immutable MIZUCHI;
    address public MIZUCHI_HOARD;
    address public MIZUCHI_BUY_BURN;

    /// @notice Time used for TWAP calculation
    uint32 public secondsAgo = 5 * 60;
    /// @notice Allowed deviation of the minAmountOut from historical price.
    uint32 public deviation = 2000;

    mapping(address => mapping(uint32 day => uint256 amount)) public depositOf;
    mapping(uint32 day => DayInfo) public dailyStats;

    // ------------------------------- EVENTS ------------------------------ //

    event UserDeposit(address indexed user, uint256 indexed amount, uint32 indexed day);
    event UserClaimed(address indexed user, uint256 indexed voltAmount, uint32 indexed day);

    // ------------------------------- ERRORS ------------------------------ //

    error AuctionsInactive();
    error NotAvailable();
    error NothingToClaim();
    error ZeroAddress();
    error ZeroInput();
    error Prohibited();
    error TWAP();

    // ------------------------------ MODIFIERS ---------------------------- //

    modifier dailyUpdate {
        _updateAuctionState();
        _;
    }

    // ----------------------------- CONSTRUCTOR --------------------------- //

    constructor(address owner, address _mizuchi) Ownable(owner) {
        if (_mizuchi == address(0)) revert ZeroAddress();
        MIZUCHI = _mizuchi;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    function depositX28(uint192 amount) external dailyUpdate {
        if (amount == 0) revert ZeroInput();
        uint32 currentDay = _getCurrentDay();
        DayInfo storage current = dailyStats[currentDay];

        IERC20(X28).safeTransferFrom(msg.sender, MIZUCHI_BUY_BURN, amount);
        depositOf[msg.sender][currentDay] += amount;
        current.totalDeposited += uint128(amount);
        emit UserDeposit(msg.sender, amount, currentDay);
    }

    function depositTitanX(uint192 amount) external dailyUpdate {
        if (amount == 0) revert ZeroInput();
        uint32 currentDay = _getCurrentDay();
        DayInfo storage current = dailyStats[currentDay];

        IERC20(TITANX).safeTransferFrom(msg.sender, address(this), amount);
        _transformTitanXtoX28(amount);
        IERC20(X28).safeTransfer(MIZUCHI_BUY_BURN, amount);

        depositOf[msg.sender][currentDay] += amount;
        current.totalDeposited += uint128(amount);
        emit UserDeposit(msg.sender, amount, currentDay);
    }

    function depositEth(uint256 minAmountOut, uint256 deadline) external dailyUpdate payable {
        if (msg.value == 0) revert ZeroInput();
        uint32 currentDay = _getCurrentDay();
        DayInfo storage current = dailyStats[currentDay];
        
        uint256 amount = _swapETHForTitanX(msg.value, minAmountOut, deadline);
        _transformTitanXtoX28(amount);
        IERC20(X28).safeTransfer(MIZUCHI_BUY_BURN, amount);

        depositOf[msg.sender][currentDay] += amount;
        current.totalDeposited += uint128(amount);
        emit UserDeposit(msg.sender, amount, currentDay);
    }

    function claim(uint32 _day) public {
        uint32 currentDay = _getCurrentDay();
        if (_day == currentDay) revert NotAvailable();

        uint256 toClaim = amountToClaim(msg.sender, _day);

        if (toClaim == 0) revert NothingToClaim();

        IERC20(MIZUCHI).safeTransfer(msg.sender, toClaim);

        depositOf[msg.sender][_day] = 0;
        emit UserClaimed(msg.sender, toClaim, _day);
    }


    function batchClaim(uint32[] calldata _days) external {
        for (uint256 i; i < _days.length; ++i) {
            claim(_days[i]);
        }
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

    function batchClaimableAmount(address _user, uint32[] calldata _days) public view returns (uint256 toClaim) {
        for (uint256 i; i < _days.length; ++i) {
            toClaim += amountToClaim(_user, _days[i]);
        }
    }
    
    function amountToClaim(address _user, uint32 _day) public view returns (uint256 toClaim) {
        uint256 depositAmount = depositOf[_user][_day];
        DayInfo memory stats = dailyStats[_day];

        return (depositAmount * stats.allocation) / stats.totalDeposited;
    }

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //

    function _updateAuctionState() internal {
        if (MINT_END > Time.blockTs()) revert AuctionsInactive();
        uint32 currentDay = _getCurrentDay();
        if (dailyStats[currentDay].allocation != 0) return;
        uint256 amountForAuction = IMizuchiHoard(MIZUCHI_HOARD).fundAuction();

        dailyStats[currentDay].allocation = uint128(amountForAuction);
    }

    function _getCurrentDay() internal view returns (uint32) {
        return Time.daysSince(MINT_END) + 1;
    }

    function _transformTitanXtoX28(uint256 amount) internal {
        IERC20(TITANX).safeIncreaseAllowance(X28, amount);
        IX28(X28).mintX28withTitanX(amount);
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