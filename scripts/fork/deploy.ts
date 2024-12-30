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
} from "../../config/constants";
import { fundWallet } from "../../config/utils";

async function main() {
    const [owner, user, user2, lpDeployer, lgndxBuyBurn] = await ethers.getSigners();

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

    await token.connect(owner).setProtocolAddresses(nft, buyburn, hoard);
    await hoard.connect(owner).setAuctionsAddress(auctions);

    const currentTimestamp = Math.floor(new Date().getTime() / 1000);
    await ethers.provider.send("evm_setNextBlockTimestamp", [currentTimestamp]);

    console.log("Mizuchi DEPLOYED TO: ", token.target);
    console.log("MizuchiHoard DEPLOYED TO: ", hoard.target);
    console.log("MizuchiInjector DEPLOYED TO: ", lpInjector.target);
    console.log("MizuchiBuyBurn DEPLOYED TO: ", buyburn.target);
    console.log("MizuchiNFT DEPLOYED TO: ", nft.target);
    console.log("MizuchiAuctions DEPLOYED TO: ", auctions.target);
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
