import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { ethers } from "hardhat";
import { MINT_START, PROTOCOL_START, TIME_LIBRARY, TITANX_ADDRESS, TITANX_HOLDER, UNISWAP_V3_ROUTER, WETH_ADDRESS, X28_ADDRESS } from "./constants";
import { fundWallet } from "./utils";

export async function deployFixture() {
    const [deployer, owner, user, user2, lpDeployer, lpInjector, lgndxBuyBurn, hoard, auctions] = await ethers.getSigners();

    /// Tokens
    const weth = await ethers.getContractAt("IWETH9", WETH_ADDRESS);
    const titanX = await ethers.getContractAt("ITITANX", TITANX_ADDRESS);
    const x28 = await ethers.getContractAt("IX28", X28_ADDRESS);

    const routerV3 = await ethers.getContractAt("ISwapRouter", UNISWAP_V3_ROUTER);

    const tokenFactory = await ethers.getContractFactory("Mizuchi");
    const token = await tokenFactory.deploy(owner, lgndxBuyBurn, lpDeployer);

    const nftFactory = await ethers.getContractFactory("MizuchiNFT");
    const nft = await nftFactory.deploy(owner, token, "contractURI", "baseURI");

    const buyburnFactory = await ethers.getContractFactory("MizuchiBuyBurn", {
        // libraries: {
        //     Time: TIME_LIBRARY,
        // },
    });
    const buyburn = await buyburnFactory.deploy(owner, token, hoard, lpInjector);

    const userTitanXBalance = await fundWallet(titanX, TITANX_HOLDER, user);

    return {
        token,
        nft,
        lpInjector,
        lgndxBuyBurn,
        hoard,
        auctions,
        weth,
        titanX,
        x28,
        deployer,
        owner,
        lpDeployer,
        user,
        user2,
        buyburn,
        routerV3,
        userTitanXBalance,
    };
}

/// BUY BURN ////

export async function mintStartFixture() {
    const data = await loadFixture(deployFixture);

    await time.increaseTo(MINT_START);

    return data;
}

export async function protocolStartFixture() {
    const data = await loadFixture(mintStartFixture);
    const { titanX, user, x28, buyburn } = data;
    const balance = 10_000_000_000n * ethers.WeiPerEther;
    await titanX.connect(user).approve(x28, ethers.MaxUint256);
    await x28.connect(user).mintX28withTitanX(balance);
    await x28.connect(user).transfer(buyburn, balance);
    await time.increaseTo(PROTOCOL_START);

    return { ...data, balance };
}
