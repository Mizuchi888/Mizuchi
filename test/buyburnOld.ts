import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { getDeadline, passDays } from "../config/utils";

import {
    MINT_START,
    PROTOCOL_START,
    TIME_LIBRARY,
    TITANX_ADDRESS,
    TITANX_HOLDER,
    UNISWAP_V3_ROUTER,
    WETH_ADDRESS,
    X28_ADDRESS,
} from "../config/constants";
import { fundWallet } from "../config/utils";

async function deployFixture() {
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

    const buyburnFactory = await ethers.getContractFactory("MizuchiBuyBurnOld", {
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

async function mintStartFixture() {
    const data = await loadFixture(deployFixture);

    await time.increaseTo(MINT_START);

    return data;
}

async function protocolStartFixture() {
    const data = await loadFixture(mintStartFixture);
    const { titanX, user, x28, buyburn } = data;
    const balance = 10_000_000_000n * ethers.WeiPerEther;
    await titanX.connect(user).approve(x28, ethers.MaxUint256);
    await x28.connect(user).mintX28withTitanX(balance);
    await x28.connect(user).transfer(buyburn, balance);
    await time.increaseTo(PROTOCOL_START);

    return { ...data, balance };
}

describe("MIZUCHI BUY BURN", function () {
    describe("Deployment && Errors", function () {
        it("Should set correct owner", async function () {
            const { buyburn, owner } = await loadFixture(deployFixture);
            expect(await buyburn.owner()).to.eq(owner);
        });
        it("Should revert while inactive", async function () {
            const { buyburn } = await loadFixture(deployFixture);
            await expect(buyburn.buyAndBurn(0, 0)).to.be.revertedWithCustomError(buyburn, "ProtocolInactive");
        });
        it("Should revert on day 1", async function () {
            const { buyburn, user2 } = await loadFixture(mintStartFixture);
            const deadline = await getDeadline();
            await expect(buyburn.connect(user2).buyAndBurn(0, deadline)).to.be.revertedWithCustomError(buyburn, "ProtocolInactive");
        });
        it("Should revert on day 1 when funded", async function () {
            const { titanX, user, x28, buyburn, user2 } = await loadFixture(mintStartFixture);
            const balance = 10_000_000_000n * ethers.WeiPerEther;
            await titanX.connect(user).approve(x28, ethers.MaxUint256);
            await x28.connect(user).mintX28withTitanX(balance);
            await x28.connect(user).transfer(buyburn, balance);
            const deadline = await getDeadline();
            await expect(buyburn.connect(user2).buyAndBurn(0, deadline)).to.be.revertedWithCustomError(buyburn, "ProtocolInactive");
        });
        it("Should buyBurn on day 2", async function () {
            const { buyburn, user2 } = await loadFixture(protocolStartFixture);
            const deadline = await getDeadline();
            console.log("///////////// B1 //////////////");
            await buyburn.connect(user2).buyAndBurn(0, deadline);
            await time.increase(350);
            const deadline2 = await getDeadline();
            console.log("///////////// B2 //////////////");
            await buyburn.connect(user2).buyAndBurn(0, deadline2);
        });
        it("Should buyBurn on day 2 - 2 intervals", async function () {
            const { buyburn, user2 } = await loadFixture(protocolStartFixture);
            await time.increase(350);
            const deadline2 = await getDeadline();
            console.log("///////////// B2-2 //////////////");
            await buyburn.connect(user2).buyAndBurn(0, deadline2);
        });
        it("Should buyBurn on last interval of day 2 - 288 intervals", async function () {
            const { buyburn, user2 } = await loadFixture(protocolStartFixture);
            await passDays(1, -10);
            const deadline1 = await getDeadline();
            console.log("///////////// B2-288 //////////////");
            await buyburn.connect(user2).buyAndBurn(0, deadline1);
            await time.increase(200);
            console.log("///////////// B3-1 //////////////");
            const deadline2 = await getDeadline();
            await buyburn.connect(user2).buyAndBurn(0, deadline2);
        });
        it("Should buyBurn on day 3 - 288 intervals", async function () {
            const { titanX, user, x28, buyburn, user2 } = await loadFixture(protocolStartFixture);
            const deadline = await getDeadline();
            console.log("///////////// B2-1 //////////////");
            await buyburn.connect(user2).buyAndBurn(0, deadline);
            const balance = 10_000_000_000n * ethers.WeiPerEther;
            await titanX.connect(user).approve(x28, ethers.MaxUint256);
            await x28.connect(user).mintX28withTitanX(balance);
            await x28.connect(user).transfer(buyburn, balance);
            await time.increase(500);
            await buyburn.connect(user2).buyAndBurn(0, await getDeadline());
            // await passDays(1, -10);
            // const deadline2 = await getDeadline();
            // console.log("///////////// B2-288 //////////////");
            // await buyburn.connect(user2).buyAndBurn(0, deadline2);
            console.log("///////////// B3-1 //////////////");
            // await time.increase(500);
            await passDays(1, 300);
            const deadline3 = await getDeadline();
            await buyburn.connect(user2).buyAndBurn(0, deadline3);
        });
    });
});
