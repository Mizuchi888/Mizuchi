import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { ethers } from "hardhat";
import {
    MINT_END,
    MINT_START,
    DAY_TWO_START,
    TIME_LIBRARY,
    TITANX_ADDRESS,
    TITANX_HOLDER,
    UNISWAP_POS_MANAGER,
    UNISWAP_V3_FACTORY,
    UNISWAP_V3_ROUTER,
    WETH_ADDRESS,
    X28_ADDRESS,
    STARTING_ALOCATION,
    LP_INJECTION_ALOCATION,
    POOL_FEE_1PERCENT,
    INITIAL_SQRT_PRICE,
    MIN_TICK,
    MAX_TICK,
    LP_POOL_SIZE,
    MAIN_LP_PERCENT,
    REWARD_START,
} from "./constants";
import { applyBPS, applyPercentage, applySlippage, fundWallet, generateSequence, getDeadline, getQuoteExactInputSingle, passDays } from "./utils";

export async function deployFixture() {
    const [deployer, owner, user, user2, lpDeployer, lgndxBuyBurn] = await ethers.getSigners();

    /// Tokens
    const weth = await ethers.getContractAt("IWETH9", WETH_ADDRESS);
    const titanX = await ethers.getContractAt("IERC20", TITANX_ADDRESS);
    const x28 = await ethers.getContractAt("IX28", X28_ADDRESS);

    const factoryV3 = await ethers.getContractAt("IUniswapV3Factory", UNISWAP_V3_FACTORY);
    const routerV3 = await ethers.getContractAt("ISwapRouter", UNISWAP_V3_ROUTER);
    const manager = await ethers.getContractAt("INonfungiblePositionManager", UNISWAP_POS_MANAGER);

    const tokenFactory = await ethers.getContractFactory("Mizuchi");
    const token = await tokenFactory.deploy(owner, lgndxBuyBurn, lpDeployer);

    const hoardFactory = await ethers.getContractFactory("MizuchiHoard");
    const hoard = await hoardFactory.deploy(owner, token);

    const lpInjectorFactory = await ethers.getContractFactory("MizuchiInjector");
    const lpInjector = await lpInjectorFactory.deploy(owner, token);

    const buyburnFactory = await ethers.getContractFactory("MizuchiBuyBurn", {
        // libraries: {
        //     Time: TIME_LIBRARY,
        // },
    });
    const buyburn = await buyburnFactory.deploy(owner, token, hoard, lpInjector);

    const nftFactory = await ethers.getContractFactory("MizuchiNFT");
    const nft = await nftFactory.deploy(owner, token, buyburn, hoard, "contractURI", "baseURI");

    const rewardsFactory = await ethers.getContractFactory("MizuchiPayoutPool");
    const rewards = await rewardsFactory.deploy(owner, token, nft);

    const auctionsFactory = await ethers.getContractFactory("MizuchiAuctions", {
        libraries: {
            Time: TIME_LIBRARY,
        },
    });
    const auctions = await auctionsFactory.deploy(owner, token, buyburn, hoard, lgndxBuyBurn);

    const _userTitanXBalance = await fundWallet(titanX, TITANX_HOLDER, user);
    const userX28Balance = _userTitanXBalance / 2n;
    const userTitanXBalance = _userTitanXBalance - userX28Balance;
    await titanX.connect(user).approve(x28, userX28Balance);
    await x28.connect(user).mintX28withTitanX(userX28Balance);

    await x28.connect(user).approve(nft, ethers.MaxUint256);
    await titanX.connect(user).approve(nft, ethers.MaxUint256);

    return {
        token,
        nft,
        buyburn,
        lpInjector,
        lgndxBuyBurn,
        hoard,
        rewards,
        auctions,
        weth,
        titanX,
        x28,
        deployer,
        owner,
        lpDeployer,
        user,
        user2,
        routerV3,
        factoryV3,
        manager,
        userTitanXBalance,
        userX28Balance,
    };
}

/// BUY BURN ////

export async function mintStartFixture() {
    const data = await loadFixture(deployFixture);
    const { token, owner, nft, hoard, buyburn, auctions, rewards, lpInjector } = data;
    await token.connect(owner).setProtocolAddresses(nft, buyburn, hoard, rewards, auctions, lpInjector);
    await time.increaseTo(MINT_START);

    return data;
}

export async function lpRequirementMintedX28() {
    const data = await loadFixture(mintStartFixture);
    const { user, nft } = data;
    await nft.connect(user).mintWithX28([8, 8, 8, 8, 5, 5, 4]);

    return { ...data };
}

export async function lpRequirementMintedTitanX() {
    const data = await loadFixture(mintStartFixture);
    const { user, nft } = data;
    await nft.connect(user).mintWithTitanX([8, 8, 8, 8, 5, 5, 4]);

    return { ...data };
}

export async function halfNftsMinted() {
    const data = await loadFixture(mintStartFixture);
    const { user, nft } = data;
    await nft.connect(user).mintWithTitanX(Array(3).fill(8));

    return { ...data };
}

export async function nftsMinted() {
    const data = await loadFixture(mintStartFixture);
    const { user, nft } = data;
    await nft.connect(user).mintWithX28(Array(3).fill(8));
    const mintTimestamp = await time.latest();
    await nft.connect(user).mintWithTitanX(Array(3).fill(8));
    await nft.connect(user).mintWithTitanX([1]);

    return { ...data, mintTimestamp };
}

export async function lpDeployedFixture() {
    const data = await loadFixture(nftsMinted);
    const { lpInjector, lpDeployer, titanX, x28, token, manager, owner, user, factoryV3, buyburn } = data;
    const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
    await token.connect(owner).distributeTokensForLps();

    /// DEPLOY X28/MZI LP
    await x28.connect(lpDeployer).approve(manager, mainLpPool);
    await token.connect(lpDeployer).approve(manager, mainLpPool);

    await manager.connect(lpDeployer).createAndInitializePoolIfNecessary(x28, token, POOL_FEE_1PERCENT, INITIAL_SQRT_PRICE);
    await manager.connect(lpDeployer).mint({
        token0: x28,
        token1: token,
        fee: POOL_FEE_1PERCENT,
        tickLower: MIN_TICK,
        tickUpper: MAX_TICK,
        amount0Desired: mainLpPool,
        amount1Desired: mainLpPool,
        amount0Min: mainLpPool,
        amount1Min: mainLpPool,
        recipient: lpDeployer,
        deadline: await getDeadline(),
    });

    /// DEPLOY TITANX/MZI LP
    await titanX.connect(user).transfer(lpDeployer, mainLpPool);
    await titanX.connect(lpDeployer).approve(manager, mainLpPool);
    await token.connect(lpDeployer).approve(manager, mainLpPool);

    await manager.connect(lpDeployer).createAndInitializePoolIfNecessary(token, titanX, POOL_FEE_1PERCENT, INITIAL_SQRT_PRICE);
    await manager.connect(lpDeployer).mint({
        token0: token,
        token1: titanX,
        fee: POOL_FEE_1PERCENT,
        tickLower: MIN_TICK,
        tickUpper: MAX_TICK,
        amount0Desired: mainLpPool,
        amount1Desired: mainLpPool,
        amount0Min: mainLpPool,
        amount1Min: mainLpPool,
        recipient: lpDeployer,
        deadline: await getDeadline(),
    });

    const x28MizuchiLp = await factoryV3.getPool(x28, token, POOL_FEE_1PERCENT);
    const titanXMizuchiLp = await factoryV3.getPool(titanX, token, POOL_FEE_1PERCENT);
    const x28MizuchiLpTokenId = await manager.tokenOfOwnerByIndex(lpDeployer, 0);
    const titanXMizuchiLpTokenId = await manager.tokenOfOwnerByIndex(lpDeployer, 1);
    await manager.connect(lpDeployer).approve(buyburn, x28MizuchiLpTokenId);
    await manager.connect(lpDeployer).approve(lpInjector, titanXMizuchiLpTokenId);

    await token.connect(owner).enableTrading(x28MizuchiLp, x28MizuchiLpTokenId, titanXMizuchiLp, titanXMizuchiLpTokenId);

    return { ...data };
}

export async function postMintFixture() {
    const data = await loadFixture(lpDeployedFixture);
    const { nft, token, user } = data;
    await time.increaseTo(MINT_END - 100);
    const tokenIds = generateSequence(7);
    await nft.connect(user).redeem(tokenIds);
    await time.increaseTo(MINT_END);
    await token.connect(user).approve(nft, ethers.MaxUint256);

    return { ...data };
}

export async function protocolBuyBurnStartFixture() {
    const data = await loadFixture(lpDeployedFixture);
    const { titanX, user, x28, buyburn } = data;
    const balance = 10_000_000_000n * ethers.WeiPerEther;
    await titanX.connect(user).approve(x28, ethers.MaxUint256);
    await x28.connect(user).mintX28withTitanX(balance);
    await x28.connect(user).transfer(buyburn, balance);
    const incentiveFeeBPS = await buyburn.incentiveFeeBPS();
    await time.increaseTo(DAY_TWO_START);

    return { ...data, balance, incentiveFeeBPS };
}

export async function feeCollectionBuyBurnFixture() {
    const data = await loadFixture(protocolBuyBurnStartFixture);
    const { token, user, buyburn, balance, incentiveFeeBPS } = data;

    await time.increaseTo(DAY_TWO_START + 86399 * 2);
    const day2Allocation = (applyBPS(balance, STARTING_ALOCATION) / 288n) * 288n;
    const day3Balance = balance - day2Allocation;
    const day3Allocation = (applyBPS(day3Balance, STARTING_ALOCATION) / 288n) * 288n;
    const allocation = day2Allocation + day3Allocation;
    const incentive = applyBPS(allocation, incentiveFeeBPS);
    const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
    const swapAmount = allocation - incentive - injectionAllocation;
    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
    const minAmountOut = applySlippage(amountOut);

    await buyburn.connect(user).buyAndBurn(minAmountOut, await getDeadline());
    return { ...data };
}

export async function lpInjectorFixture() {
    const data = await loadFixture(lpDeployedFixture);
    const { lpInjector, lpDeployer, titanX, x28, token, manager, owner, user, factoryV3 } = data;

    const amount = 25_000_000_000n * ethers.WeiPerEther;
    await titanX.connect(user).transfer(lpDeployer, amount);
    /// TITANX MZI PAIR
    await titanX.connect(lpDeployer).approve(manager, amount);
    await token.connect(lpDeployer).approve(manager, amount);

    await manager.connect(lpDeployer).createAndInitializePoolIfNecessary(token, titanX, POOL_FEE_1PERCENT, INITIAL_SQRT_PRICE);
    await manager.connect(lpDeployer).mint({
        token0: token,
        token1: titanX,
        fee: POOL_FEE_1PERCENT,
        tickLower: MIN_TICK,
        tickUpper: MAX_TICK,
        amount0Desired: amount,
        amount1Desired: amount,
        amount0Min: amount,
        amount1Min: amount,
        recipient: lpDeployer,
        deadline: await getDeadline(),
    });
    const x28MizuchiLp = await factoryV3.getPool(x28, token, POOL_FEE_1PERCENT);
    const titanXMizuchiLp = await factoryV3.getPool(titanX, token, POOL_FEE_1PERCENT);
    const lpTokenId = await manager.tokenOfOwnerByIndex(lpDeployer, 0);
    await manager.connect(lpDeployer).approve(lpInjector, lpTokenId);
    await lpInjector.connect(owner).enableInjector(x28MizuchiLp, titanXMizuchiLp, lpTokenId);
    return { ...data, titanXMizuchiLp };
}

export async function lpInjectorFundedFixture() {
    const data = await loadFixture(lpInjectorFixture);
    const { titanX, user, x28, lpInjector, owner } = data;

    const balance = 10_000_000_000n * ethers.WeiPerEther;
    await titanX.connect(user).approve(x28, ethers.MaxUint256);
    await x28.connect(user).mintX28withTitanX(balance);
    await x28.connect(user).transfer(lpInjector, balance);
    const incentiveFeeBPS = await lpInjector.incentiveFeeBPS();
    const capPerCall = await lpInjector.capPerCall();
    const interval = await lpInjector.interval();

    return { ...data, balance, incentiveFeeBPS, capPerCall, interval };
}

export async function hoardFundedFixture() {
    const data = await loadFixture(lpDeployedFixture);
    const { token, user, x28, titanX, hoard, nft, auctions, user2 } = data;
    await time.increaseTo(MINT_END - 300);
    await nft.connect(user).setApprovalForAll(nft, true);
    await nft.connect(user).redeem([1, 2]);
    await token.connect(user).transfer(hoard, await token.balanceOf(user));
    const balance = await token.balanceOf(hoard);
    const allocationBPS = await hoard.allocationBPS();

    await x28.connect(user).approve(auctions, ethers.MaxUint256);
    await x28.connect(user2).approve(auctions, ethers.MaxUint256);
    await titanX.connect(user).approve(auctions, ethers.MaxUint256);
    await titanX.connect(user2).approve(auctions, ethers.MaxUint256);
    await time.increaseTo(MINT_END);

    return { ...data, balance, allocationBPS };
}

export async function multipleDayAuctionsFixture() {
    const data = await loadFixture(hoardFundedFixture);
    const { token, user, x28, titanX, hoard, nft, auctions, user2 } = data;
    const day1Allocation = await hoard.getNextAllocation();
    const deposit1 = 100_000n * ethers.WeiPerEther;
    const deposit2 = await getQuoteExactInputSingle(WETH_ADDRESS, TITANX_ADDRESS, ethers.parseEther("0.5"));
    const deposit4 = 1_000_000_000n * ethers.WeiPerEther;

    await auctions.connect(user).depositX28(deposit1);
    await auctions.connect(user2).depositEth(applySlippage(deposit2), await getDeadline(), { value: ethers.parseEther("0.5") });
    const deposit3 = await getQuoteExactInputSingle(WETH_ADDRESS, TITANX_ADDRESS, ethers.parseEther("1.5"));
    await time.increaseTo(MINT_END + 86400);
    const day2Allocation = await hoard.getNextAllocation();
    await auctions.connect(user2).depositEth(applySlippage(deposit3), await getDeadline(), { value: ethers.parseEther("1.5") });
    await time.increaseTo(MINT_END + 86400 * 2 - 2000);
    await auctions.connect(user).depositTitanX(deposit4);

    const totalDeposited = deposit1 + deposit2 + deposit3 + deposit4;

    return { ...data, deposit1, deposit2, deposit3, deposit4, totalDeposited, day1Allocation, day2Allocation };
}

// REWARD POOL
export async function rewardsFundedFixture() {
    const data = await loadFixture(lpDeployedFixture);
    const { token, x28, user, rewards, routerV3 } = data;
    const userBalance = await x28.balanceOf(user);
    const incentiveFeeBPS = await rewards.incentiveFeeBPS();
    await x28.connect(user).approve(routerV3, ethers.MaxUint256);
    await routerV3.connect(user).exactInputSingle({
        tokenIn: X28_ADDRESS,
        tokenOut: token,
        fee: POOL_FEE_1PERCENT,
        recipient: rewards,
        deadline: await getDeadline(),
        amountIn: userBalance / 2n,
        amountOutMinimum: 0n,
        sqrtPriceLimitX96: 0,
    });
    const balance = await token.balanceOf(rewards);
    return { ...data, balance, incentiveFeeBPS };
}

export async function firstRewardCycleFixture() {
    const data = await loadFixture(rewardsFundedFixture);
    await time.increaseTo(REWARD_START);
    return data;
}

export async function firstCycleClaimFixture() {
    const data = await loadFixture(firstRewardCycleFixture);
    const { rewards, user } = data;
    await rewards.connect(user).updateCycle();
    return data;
}

export async function twoCycleClaimFixture() {
    const data = await loadFixture(firstCycleClaimFixture);
    const { rewards, nft, token, user } = data;
    await rewards.connect(user).batchClaimRewards([1, 2]);
    await passDays(8);
    await nft.connect(user).redeem([2, 3]);
    const updatedBalance = await token.balanceOf(user);
    await token.connect(user).transfer(rewards, updatedBalance);
    await rewards.updateCycle();
    return data;
}
