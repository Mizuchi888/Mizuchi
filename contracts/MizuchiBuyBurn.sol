// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/token/ERC721/utils/ERC721Holder.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "@uniswap/v3-periphery/contracts/interfaces/INonfungiblePositionManager.sol";
import "@uniswap/v3-core/contracts/interfaces/IUniswapV3Pool.sol";
import "./interfaces/IX28.sol";
import "./lib/constants.sol";

/// @title Mizuchi Buy, Burn & Recycle Contract
contract MizuchiBuyBurn is Ownable2Step, ERC721Holder {
    using SafeERC20 for IERC20;
    // -------------------------- STATE VARIABLES -------------------------- //

    address public immutable MIZUCHI;
    address public MIZUCHIS_HOARD;

    uint256 public LP_ID;

    // ------------------------------- EVENTS ------------------------------ //

    event FeesCollected(uint256 x28Amount, uint256 mziAmount);

    // ------------------------------- ERRORS ------------------------------ //

    error Unauthorized();
    error ZeroAddress();

    // ------------------------------ MODIFIERS ---------------------------- //

    modifier onlyToken() {
        if (msg.sender != MIZUCHI) revert Unauthorized();
        _;
    }

    // ----------------------------- CONSTRUCTOR --------------------------- //

    constructor(address _owner, address _mizuchi) Ownable(_owner) {
        if (_mizuchi == address(0)) revert ZeroAddress();
        MIZUCHI = _mizuchi;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //


    function collectFees() external {
        (address token0, address token1) = _getPoolConfig();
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