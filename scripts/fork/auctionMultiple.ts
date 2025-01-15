import { ethers } from "hardhat";
import { LP_POOL_SIZE, MAIN_LP_PERCENT, TIME_LIBRARY, TITANX_ADDRESS, TITANX_HOLDER, WETH_ADDRESS, X28_ADDRESS } from "../../config/constants";
import { applyPercentage, applySlippage, fundWallet, getDeadline, getQuoteExactInputSingle } from "../../config/utils";

const CURRENT_TIME = Math.floor(new Date().getTime() / 1000);

const ACTUAL_START = 1735750220;
const MINT_END = ACTUAL_START + 86400 * 8;
const START_TIME = CURRENT_TIME - 86400 * 10;
console.log("SET START TO: ", START_TIME);

async function main() {
    const [owner, user, user2, lpDeployer, lgndxBuyBurn] = await ethers.getSigners();

    /// Tokens
    const titanX = await ethers.getContractAt("IERC20", TITANX_ADDRESS);
    const x28 = await ethers.getContractAt("IX28", X28_ADDRESS);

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

    await token.connect(owner).setProtocolAddresses(nft, buyburn, hoard, rewards, auctions);

    await ethers.provider.send("evm_setNextBlockTimestamp", [ACTUAL_START]);

    await titanX.connect(user).approve(nft, ethers.MaxUint256);
    await x28.connect(user).approve(nft, ethers.MaxUint256);

    await nft.connect(user).mintWithX28(Array(3).fill(8));
    await nft.connect(user).mintWithTitanX(Array(3).fill(8));
    await nft.connect(user).mintWithTitanX([1]);

    const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
    await token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline());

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
