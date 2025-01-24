import { ethers } from "hardhat";
import {
    LP_INJECTION_ALOCATION,
    LP_POOL_SIZE,
    MAIN_LP_PERCENT,
    TIME_LIBRARY,
    TITANX_ADDRESS,
    TITANX_HOLDER,
    WETH_ADDRESS,
    X28_ADDRESS,
} from "../../config/constants";
import { applyBPS, applyPercentage, applySlippage, fundWallet, generateSequence, getDeadline, getQuoteExactInputSingle } from "../../config/utils";

const CURRENT_TIME = Math.floor(new Date().getTime() / 1000);

const ACTUAL_START = 1735750800;
const DAY = 86400;
const BUYBURN_START = ACTUAL_START + DAY;

const DEV_OFSET = CURRENT_TIME - (BUYBURN_START + DAY);
console.log("DEV OFFSET: ", DEV_OFSET);

async function main() {
    const [owner, user, user2, lpDeployer, lgndxBuyBurn] = await ethers.getSigners();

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

    await nft.connect(user).mintWithX28(generateSequence(8));
    await nft.connect(user).mintWithTitanX(Array(3).fill(8));
    await nft.connect(user).mintWithTitanX([1]);
    await nft.connect(user).mintWithTitanX(Array(3).fill(8));

    const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
    await token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline());

    await x28.connect(user).transfer(buyburn, userX28Balance / 10n);

    await ethers.provider.send("evm_setNextBlockTimestamp", [BUYBURN_START]);

    const balance = await x28.balanceOf(buyburn);
    const incentiveFeeBPS = await buyburn.incentiveFeeBPS();

    const [nextAmount] = await buyburn.calculateCurrentInterval(BUYBURN_START, balance);

    const injectionAllocation = applyBPS(nextAmount, LP_INJECTION_ALOCATION);
    const incentiveFee = applyBPS(nextAmount, incentiveFeeBPS);
    const swapAmount = nextAmount - incentiveFee - injectionAllocation;
    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
    const minAmountOutMzi = applySlippage(amountOut);

    await buyburn.buyAndBurn(minAmountOutMzi, await getDeadline(1000000));

    await ethers.provider.send("evm_setNextBlockTimestamp", [BUYBURN_START + DAY]);
    const incentiveFeeBPS2 = await buyburn.incentiveFeeBPS();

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
