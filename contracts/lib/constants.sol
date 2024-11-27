// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "../interfaces/ITitanOnBurn.sol";
import "@openzeppelin/contracts/interfaces/IERC20.sol";

// ===================== Contract Addresses =====================================
address constant WETH9 = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
address constant TITANX = 0xF19308F923582A6f7c465e5CE7a9Dc1BEC6665B1;
address constant X28 = 0x5c47902c8C80779CB99235E42C354E53F38C3B0d;

address constant TITANX_WETH_POOL = 0xc45A81BC23A64eA556ab4CdF08A86B61cdcEEA8b;
address constant TITANX_X28_POOL = 0x99f60479da6A49D55eBA34893958cdAACc710eE9;

// ===================== MINT ===================================================
uint256 constant PROTOCOL_START = 1731430800;
uint256 constant MINT_END = PROTOCOL_START + 8 days;
uint256 constant LP_POOL_SIZE = 62_500_000_000 ether;

uint8 constant MAIN_LP_PERCENT = 40;
uint8 constant SECONDARY_LP_PERCENT = 8;
uint8 constant BUY_BURN_PERCENT = 88;
uint8 constant LGNDX_BUY_BURN_PERCENT = 4;
uint8 constant GENESIS_PERCENT = 8;

uint8 constant PERCENTAGE_BASE = 100;
uint16 constant BPS_BASE = 100_00;

// ===================== NFT ===================================================
uint8 constant BURN_FEE_START = 55;
uint8 constant BURN_FEE_DECREASE = 2;
uint8 constant BURN_FEE_DEFAULT = 3;

uint256 constant BITPOS_NFT_TIER = 0;
uint256 constant BITMASK_NFT_TIER = (1 << 8) - 1;

uint256 constant BITPOS_TIMESTAMP = 8;
uint256 constant BITMASK_TIMESTAMP = (1 << 160) - 1;

// ===================== UNISWAP Interface ======================================
address constant UNISWAP_V3_FACTORY = 0x1F98431c8aD98523631AE4a59f267346ea31F984;
address constant UNISWAP_POS_MANAGER = 0xC36442b4a4522E871399CD717aBDD847Ab11FE88;
address constant UNISWAP_V3_ROUTER = 0xE592427A0AEce92De3Edee1F18E0157C05861564;
uint24 constant POOL_FEE_1PERCENT = 10000;
int24 constant MIN_TICK = -887200;
int24 constant MAX_TICK = 887200;
uint160 constant INITIAL_SQRT_PRICE = 79228162514264337593543950336;

// ===================== Interface IDs ==========================================
bytes4 constant INTERFACE_ID_ERC165 = 0x01ffc9a7;
bytes4 constant INTERFACE_ID_ERC20 = type(IERC20).interfaceId;
bytes4 constant INTERFACE_ID_ERC721 = 0x80ac58cd;
bytes4 constant INTERFACE_ID_ERC721Metadata = 0x5b5e139f;
bytes4 constant INTERFACE_ID_ITITANONBURN = type(ITitanOnBurn).interfaceId;
