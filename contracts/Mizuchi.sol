// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import "@openzeppelin/contracts/interfaces/IERC20.sol";
import "@openzeppelin/contracts/interfaces/IERC165.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";
import "./interfaces/IMizuchiBuyBurn.sol";
import "./interfaces/IMizuchiNFT.sol";
import "./interfaces/IMizuchiInjector.sol";
import "./interfaces/IMizuchiHoard.sol";
import "./interfaces/IX28.sol";
import "./lib/constants.sol";

/// @title Mizuchi Token Contract
contract Mizuchi is ERC20, Ownable2Step, IERC165 {
    using SafeERC20 for IERC20;
    using SafeERC20 for IX28;

    // -------------------------- STATE VARIABLES -------------------------- //

    address public MIZUCHI_NFT;
    address public MIZUCHI_BUY_BURN;
    address public MIZUCHI_HOARD;
    address public MIZUCHI_INJECTOR;
    address public immutable LGNDX_BUY_BURN;
    address public immutable LP_DEPLOYER;

    /// @notice Have tokens for LP formation been distributed.
    bool public tokensDistributed;

    /// @notice Trading is disabled until LP is created.
    bool public tradingEnabled;

    /// @notice After LP is deployed and mint is over 8% of the total minted MZI will be additionally minted to Auctions.
    bool public mintFinalized;

    /// @notice Total MZI tokens burned to date.
    uint256 public totalBurned;

    /// @notice Temporary whitelisted addresses for mints and LP deployment.
    mapping(address => bool) public deployWhitelist;

    // ------------------------------- EVENTS ------------------------------ //

    event Distribution();

    // ------------------------------- ERRORS ------------------------------ //

    error MintActive();
    error ZeroAddress();
    error ZeroInput();
    error Prohibited();
    error NoAllocation();
    error Unauthorized();
    error TradingDisabled();

    // ------------------------------ MODIFIERS ---------------------------- //

    modifier onlyNft() {
        if (msg.sender != MIZUCHI_NFT) revert Unauthorized();
        _;
    }

    // ----------------------------- CONSTRUCTOR --------------------------- //

    constructor(address _owner, address _lgndxBuyBurn, address _lpDeployer) ERC20("Mizuchi", "MZI") Ownable(_owner) {
        if (_lgndxBuyBurn == address(0)) revert ZeroAddress();
        if (_lpDeployer == address(0)) revert ZeroAddress();
        LGNDX_BUY_BURN = _lgndxBuyBurn;
        LP_DEPLOYER = _lpDeployer;
        deployWhitelist[LP_DEPLOYER] = true;
        deployWhitelist[address(0)] = true;
    }

    // --------------------------- PUBLIC FUNCTIONS ------------------------ //

    /// @notice Handles the mint of the NFT, by minting tokens to Wyrmhole.
    /// @param amount The amount to mint.
    /// @dev This function is only callable by the NFT contract.
    function handleMint(uint256 amount) external onlyNft {
        _mint(MIZUCHI_NFT, amount);
    }

    /// @notice Transforms TitanX to X28, and distributes X28.
    /// @dev Can only be called when the trading has been enabled.
    function distribute() public {
        if (!tradingEnabled) revert Prohibited();
        IERC20 titanX = IERC20(TITANX);
        uint256 titanXBalance = titanX.balanceOf(address(this));
        IX28 x28 = IX28(X28);
        if (titanXBalance > 0) {
            titanX.safeIncreaseAllowance(X28, titanXBalance);
            x28.mintX28withTitanX(titanXBalance);
        }
        uint256 allocation = x28.balanceOf(address(this));
        if (allocation == 0) revert NoAllocation();
        uint256 lgndXBuyBurnAmount = _applyPercentage(allocation, LGNDX_BUY_BURN_PERCENT);
        uint256 genesisAmount = _applyPercentage(allocation, GENESIS_PERCENT);
        uint256 buyBurnAmount = allocation - lgndXBuyBurnAmount - genesisAmount;
        x28.safeTransfer(MIZUCHI_BUY_BURN, buyBurnAmount);
        x28.safeTransfer(LGNDX_BUY_BURN, lgndXBuyBurnAmount);
        x28.safeTransfer(owner(), genesisAmount);
        emit Distribution();
    }

    /// @notice Burns the specified amount of tokens from the user's balance.
    /// @param value The amount of tokens in wei.
    function burn(uint256 value) public virtual {
        totalBurned += value;
        _burn(msg.sender, value);
    }

    function finalizeMint() external {
        if (block.timestamp < MINT_END) revert MintActive();
        if (!tradingEnabled || mintFinalized) revert Prohibited();
        uint256 auctionsSeedAmount = _applyPercentage(totalMinted(), AUCTIONS_SEED_PERCENT);
        _mint(MIZUCHI_HOARD, auctionsSeedAmount);
        mintFinalized = true;
    }

    // ----------------------- MINT MANAGEMENT FUNCTIONS -------------------- //

    /// @notice Distributes the funds required for LP creation.
    /// @dev Also transforms TitanX to X28.
    function distributeTokensForLps() external onlyOwner {
        if (tokensDistributed) revert Prohibited();
        IERC20 titanX = IERC20(TITANX);
        IX28 x28 = IX28(X28);
        uint256 titanXBalance = titanX.balanceOf(address(this));
        uint256 x28Balance = x28.balanceOf(address(this));
        uint256 availableBalance = titanXBalance + x28Balance;
        uint256 initialPool;
        if (availableBalance < LP_POOL_SIZE) {
            if (MINT_END > block.timestamp) revert MintActive();
            initialPool = availableBalance;
        } else {
            initialPool = LP_POOL_SIZE;
        }

        uint256 mainLpPool = _applyPercentage(initialPool, MAIN_LP_PERCENT);
        uint256 secondaryLpPool = _applyPercentage(initialPool, SECONDARY_LP_PERCENT);
        uint256 genesisAmount = _applyPercentage(initialPool, GENESIS_PERCENT);
        uint256 lgndXBuyBurnAmount = _applyPercentage(initialPool, LGNDX_BUY_BURN_PERCENT);

        // send TitanX for TitanX/MZI pair if available
        if (titanXBalance >= mainLpPool) {
            titanX.safeTransfer(LP_DEPLOYER, mainLpPool);
            uint256 diff = titanXBalance - mainLpPool;
            if (diff > 0) {
                titanX.safeIncreaseAllowance(X28, diff);
                x28.mintX28withTitanX(diff);
            }
        } else {
            uint256 diff = mainLpPool - titanXBalance;
            if (titanXBalance > 0) titanX.safeTransfer(LP_DEPLOYER, titanXBalance);
            x28.safeTransfer(LP_DEPLOYER, diff);
        }

        _mint(LP_DEPLOYER, (mainLpPool * 2) + secondaryLpPool);
        x28.safeTransfer(LP_DEPLOYER, mainLpPool + secondaryLpPool);
        x28.safeTransfer(LGNDX_BUY_BURN, lgndXBuyBurnAmount);
        x28.safeTransfer(owner(), genesisAmount);

        tokensDistributed = true;
    }

    /// @notice Connects contracts to deployed LPs and enables trading.
    /// @param x28MizuchiLp Address of the X28/MZI pair.
    /// @param x28MizuchiLpTokenId Token ID of the Uniswap V3 X28/MZI pair NFT.
    /// @param titanXMizuchiLp Address of the TITANX/MZI pair.
    /// @param titanXMizuchiLpTokenId Token ID of the Uniswap V3 TitanX/MZI pair NFT.
    /// @dev Can only be called once.
    function enableTrading(address x28MizuchiLp, uint256 x28MizuchiLpTokenId, address titanXMizuchiLp, uint256 titanXMizuchiLpTokenId) external onlyOwner {
        if (!tokensDistributed || tradingEnabled) revert Prohibited();
        if (x28MizuchiLp == address(0)) revert ZeroAddress();
        if (titanXMizuchiLp == address(0)) revert ZeroAddress();
        if (x28MizuchiLpTokenId == 0) revert ZeroInput();
        if (titanXMizuchiLpTokenId == 0) revert ZeroInput();

        IMizuchiBuyBurn(MIZUCHI_BUY_BURN).enableBuyBurn(x28MizuchiLp, x28MizuchiLpTokenId);
        IMizuchiInjector(MIZUCHI_INJECTOR).enableInjector(x28MizuchiLp, titanXMizuchiLp, titanXMizuchiLpTokenId);
        IMizuchiNFT(MIZUCHI_NFT).setMizuchiX28Lp(x28MizuchiLp);
        tradingEnabled = true;
    }

    // ----------------------- ADMINISTRATIVE FUNCTIONS -------------------- //

    /// @notice Sets the required addresses for the Mizuchi protocol.
    /// @param _mizuchiNft The address of the Mizuchi NFT contract.
    /// @param _mizuchiBuyBurn The address of the Mizuchi Buy, Burn & Fuel contract.
    /// @param _mizuchiBuyBurn The address of the Mizuchi's Hoard contract.
    /// @param _mizuchiPayoutPool The address of the Mizuchi Payout Pool contract.
    /// @dev Can only be called once.
    function setProtocolAddresses(address _mizuchiNft, address _mizuchiBuyBurn, address _mizuchiHoard, address _mizuchiPayoutPool, address _mizuchiAuctions, address _mizuchiInjector) external onlyOwner {
        if (MIZUCHI_NFT != address(0)) revert Prohibited();
        if (_mizuchiNft == address(0)) revert ZeroAddress();
        if (_mizuchiHoard == address(0)) revert ZeroAddress();
        if (_mizuchiBuyBurn == address(0)) revert ZeroAddress();
        if (_mizuchiPayoutPool == address(0)) revert ZeroAddress();
        if (_mizuchiAuctions == address(0)) revert ZeroAddress();
        if (_mizuchiInjector == address(0)) revert ZeroAddress();

        MIZUCHI_NFT = _mizuchiNft;
        MIZUCHI_HOARD = _mizuchiHoard;
        MIZUCHI_BUY_BURN = _mizuchiBuyBurn;
        MIZUCHI_INJECTOR = _mizuchiInjector;
        IMizuchiNFT(MIZUCHI_NFT).setProtocolAddresses(_mizuchiPayoutPool);
        IMizuchiBuyBurn(MIZUCHI_BUY_BURN).setProtocolAddresses(_mizuchiPayoutPool);
        IMizuchiHoard(MIZUCHI_HOARD).setProtocolAddresses(_mizuchiAuctions);
    }

    /// @notice Changes whitelist status during LP formation.
    /// @param operator Address of the operator.
    /// @param allowed Is operator allowed to transfer tokens.
    function setDeployWhitelist(address operator, bool allowed) external onlyOwner {
        deployWhitelist[operator] = allowed;
    }

    // ---------------------------- VIEW FUNCTIONS ------------------------- //

    /// @notice Is distribution of tokens from mints currently available.
    function isDistributionAvailable() external view returns (bool) {
        if (!tradingEnabled) return false;
        uint256 titanXBalance = IERC20(TITANX).balanceOf(address(this));
        uint256 x28Balance = IX28(X28).balanceOf(address(this));
        return titanXBalance > 0 || x28Balance > 0;
    }

    function totalMinted() public view returns (uint256) {
        return totalSupply() + totalBurned;
    }

    function supportsInterface(bytes4 interfaceId) public view virtual override(IERC165) returns (bool) {
        return interfaceId == INTERFACE_ID_ERC165 || interfaceId == INTERFACE_ID_ERC20;
    }

    // -------------------------- INTERNAL FUNCTIONS ----------------------- //

    function _update(address from, address to, uint256 amount) internal override {
        if (!tradingEnabled) {
            if (deployWhitelist[from]) {
                super._update(from, to, amount);
            } else {
                revert TradingDisabled();
            }
        } else {
            super._update(from, to, amount);
        }
    }

    function _applyPercentage(uint256 amount, uint8 percents) internal pure returns (uint256) {
        return amount * percents / PERCENTAGE_BASE;
    }
}
