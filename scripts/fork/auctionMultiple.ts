import { ethers } from "hardhat";
import {
    INITIAL_SQRT_PRICE,
    LP_POOL_SIZE,
    MAIN_LP_PERCENT,
    MAX_TICK,
    MIN_TICK,
    POOL_FEE_1PERCENT,
    TIME_LIBRARY,
    TITANX_ADDRESS,
    TITANX_HOLDER,
    UNISWAP_POS_MANAGER,
    UNISWAP_V3_FACTORY,
    WETH_ADDRESS,
    X28_ADDRESS,
} from "../../config/constants";
import { applyPercentage, applySlippage, fundWallet, getDeadline, getQuoteExactInputSingle } from "../../config/utils";

const CURRENT_TIME = Math.floor(new Date().getTime() / 1000);

const ACTUAL_START = 1739032820;
const MINT_END = ACTUAL_START + 86400 * 8;
const START_TIME = CURRENT_TIME - 86400 * 10;
console.log("SET START TO: ", START_TIME);

async function main() {
    const [owner, user, user2, lpDeployer, lgndxBuyBurn] = await ethers.getSigners();

    /// Tokens
    const titanX = await ethers.getContractAt("IERC20", TITANX_ADDRESS);
    const x28 = await ethers.getContractAt("IX28", X28_ADDRESS);
    const manager = await ethers.getContractAt("INonfungiblePositionManager", UNISWAP_POS_MANAGER);
    const factoryV3 = await ethers.getContractAt("IUniswapV3Factory", UNISWAP_V3_FACTORY);

    const tokenFactory = await ethers.getContractFactory("Mizuchi");
    const token = await tokenFactory.deploy(owner, lgndxBuyBurn, lpDeployer);

    const hoardFactory = await ethers.getContractFactory("MizuchiHoard");
    const hoard = await hoardFactory.deploy(owner, token);

    const lpInjectorFactory = await ethers.getContractFactory("MizuchiInjector");
    const lpInjector = await lpInjectorFactory.deploy(owner, token);

    const buyburnFactory = await ethers.getContractFactory("MizuchiBuyBurn");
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

    await token.connect(owner).setProtocolAddresses(nft, buyburn, hoard, rewards, auctions, lpInjector);

    await ethers.provider.send("evm_setNextBlockTimestamp", [ACTUAL_START]);

    await titanX.connect(user).approve(nft, ethers.MaxUint256);
    await x28.connect(user).approve(nft, ethers.MaxUint256);

    await nft.connect(user).mintWithX28(Array(3).fill(8));
    await nft.connect(user).mintWithTitanX(Array(3).fill(8));
    await nft.connect(user).mintWithTitanX([1]);
    await token.connect(owner).distributeTokensForLps();

    const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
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

    await ethers.provider.send("evm_setNextBlockTimestamp", [MINT_END - 300]);
    await nft.connect(user).setApprovalForAll(nft, true);
    await nft.connect(user).redeem([1, 2]);
    await token.connect(user).transfer(hoard, await token.balanceOf(user));

    await x28.connect(user).approve(auctions, ethers.MaxUint256);
    await x28.connect(user2).approve(auctions, ethers.MaxUint256);
    await titanX.connect(user).approve(auctions, ethers.MaxUint256);
    await titanX.connect(user2).approve(auctions, ethers.MaxUint256);

    await ethers.provider.send("evm_setNextBlockTimestamp", [MINT_END]);

    const deposit1 = 100_000n * ethers.WeiPerEther;
    const deposit2 = await getQuoteExactInputSingle(WETH_ADDRESS, TITANX_ADDRESS, ethers.parseEther("0.5"));
    const deposit4 = 1_000_000_000n * ethers.WeiPerEther;

    await auctions.connect(user).depositX28(deposit1);
    await auctions.connect(user2).depositEth(applySlippage(deposit2), await getDeadline(), { value: ethers.parseEther("0.5") });
    const deposit3 = await getQuoteExactInputSingle(WETH_ADDRESS, TITANX_ADDRESS, ethers.parseEther("1.5"));
    await ethers.provider.send("evm_setNextBlockTimestamp", [MINT_END + 86400]);
    await auctions.connect(user2).depositEth(applySlippage(deposit3), await getDeadline(10000000), { value: ethers.parseEther("1.5") });
    await ethers.provider.send("evm_setNextBlockTimestamp", [MINT_END + 86400 * 2 - 2000]);
    await auctions.connect(user).depositTitanX(deposit4);

    await ethers.provider.send("evm_setNextBlockTimestamp", [CURRENT_TIME]);

    console.log("Mizuchi DEPLOYED TO: ", token.target);
    console.log("MizuchiHoard DEPLOYED TO: ", hoard.target);
    console.log("MizuchiInjector DEPLOYED TO: ", lpInjector.target);
    console.log("MizuchiBuyBurn DEPLOYED TO: ", buyburn.target);
    console.log("MizuchiNFT DEPLOYED TO: ", nft.target);
    console.log("MizuchiAuctions DEPLOYED TO: ", auctions.target);
    console.log("MizuchiPayoutPool DEPLOYED TO: ", rewards.target);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
