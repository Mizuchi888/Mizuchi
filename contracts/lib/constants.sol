// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.26;

import "@openzeppelin/contracts/interfaces/IERC20.sol";

// ===================== Contract Addresses =====================================
address constant WETH9 = 0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2;
address constant TITANX = 0xF19308F923582A6f7c465e5CE7a9Dc1BEC6665B1;
address constant X28 = 0x5c47902c8C80779CB99235E42C354E53F38C3B0d;

address constant TITANX_WETH_POOL = 0xc45A81BC23A64eA556ab4CdF08A86B61cdcEEA8b;
address constant TITANX_X28_POOL = 0x99f60479da6A49D55eBA34893958cdAACc710eE9;

// ===================== MINT ===================================================
uint32 constant MINT_START = 1735903600;
uint32 constant DAY_TWO_START = MINT_START + 1 days;
uint32 constant MINT_END = MINT_START + 8 days;
uint256 constant LP_POOL_SIZE = 62_500_000_000 ether;

uint8 constant MAIN_LP_PERCENT = 40;
uint8 constant SECONDARY_LP_PERCENT = 8;
uint8 constant LGNDX_BUY_BURN_PERCENT = 4;
uint8 constant GENESIS_PERCENT = 8;
uint8 constant AUCTIONS_SEED_PERCENT = 22;

uint8 constant PERCENTAGE_BASE = 100;
uint16 constant BPS_BASE = 100_00;

// ===================== NFT ===================================================
uint8 constant SERPENT_DUE_START = 55;
uint8 constant SERPENT_DUE_DECREASE = 2;
uint8 constant SERPENT_DUE_DEFAULT = 3;

uint256 constant BITPOS_NFT_TIER = 0;
uint256 constant BITMASK_NFT_TIER = (1 << 8) - 1;

uint256 constant BITPOS_TIMESTAMP = 8;
uint256 constant BITMASK_TIMESTAMP = (1 << 32) - 1;

uint256 constant BITPOS_MULTIPLIER = 40;
uint256 constant BITMASK_MULTIPLIER = (1 << 16) - 1;

uint256 constant BITPOS_MINT_CYCLE = 56;
uint256 constant BITMASK_MINT_CYCLE = (1 << 16) - 1;

uint256 constant BITPOS_BURN_CYCLE = 72;
uint256 constant BITMASK_BURN_CYCLE = (1 << 16) - 1;

uint256 constant BITPOS_BURN_ADDRESS = 88;
uint256 constant BITMASK_BURN_ADDRESS = (1 << 160) - 1;

// BUY BURN
uint16 constant STARTING_ALOCATION = 8_00;
uint16 constant LP_INJECTION_ALOCATION = 10_00;
uint16 constant HOARD_ALOCATION = 56_00;
uint16 constant REWARD_ALOCATION = 22_00;
uint32 constant INTERVAL_TIME = 5 minutes;
uint32 constant INTERVALS_PER_DAY = uint32(24 hours / INTERVAL_TIME);

// PAYOUT POOL
uint256 constant REWARD_CYCLE_LENGTH = 8 days;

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
