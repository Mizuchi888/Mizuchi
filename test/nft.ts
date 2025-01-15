import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers, network } from "hardhat";

import { deployFixture, lpDeployedFixture, mintStartFixture, postMintFixture } from "../config/fixtures";
import { DAY, MINT_END, MINT_START, SERPENT_DUE_DEFAULT, TITANX_ADDRESS, WETH_ADDRESS, X28_ADDRESS } from "../config/constants";
import {
    applyMaxAmountSlippage,
    applyPercentage,
    createRandomTierArray,
    getDeadline,
    getQuoteExactOutputSingle,
    getTierMultiplier,
    getTotalPrice,
    makeSnapshot,
    passDays,
    revertSnaphsot,
} from "../config/utils";

describe("MIZUCHI NFTS", function () {
    describe("Deployment && Errors", function () {
        it("Should set correct addresses", async function () {
            const { nft, owner, hoard, buyburn, token } = await loadFixture(deployFixture);
            expect(await nft.owner()).to.eq(owner);
            expect(await nft.MIZUCHI()).to.eq(token);
            expect(await nft.MIZUCHI_HOARD()).to.eq(hoard);
            expect(await nft.MIZUCHI_BUY_BURN()).to.eq(buyburn);
        });
        it("Should revert mints before sale", async function () {
            const { nft, user } = await loadFixture(deployFixture);
            await expect(nft.connect(user).mintWithX28([1])).to.be.revertedWithCustomError(nft, "MintInactive");
            await expect(nft.connect(user).mintWithTitanX([1])).to.be.revertedWithCustomError(nft, "MintInactive");
            await expect(nft.connect(user).mintWithEth([1], 0)).to.be.revertedWithCustomError(nft, "MintInactive");
        });
        it("Should revert mints before sale", async function () {
            const { nft, user } = await loadFixture(deployFixture);
            await expect(nft.connect(user).mintWithX28([1])).to.be.revertedWithCustomError(nft, "MintInactive");
            await expect(nft.connect(user).mintWithTitanX([1])).to.be.revertedWithCustomError(nft, "MintInactive");
            await expect(nft.connect(user).mintWithEth([1], 0)).to.be.revertedWithCustomError(nft, "MintInactive");
        });
        it("Should revert mints if protocol addresses not set", async function () {
            const { nft, user } = await loadFixture(deployFixture);
            await time.increaseTo(MINT_START);
            await expect(nft.connect(user).mintWithX28([1])).to.be.revertedWithCustomError(nft, "Unauthorized");
            await expect(nft.connect(user).mintWithTitanX([1])).to.be.revertedWithCustomError(nft, "Unauthorized");
            await expect(nft.connect(user).mintWithEth([1], await getDeadline(), { value: ethers.WeiPerEther })).to.be.revertedWithCustomError(
                nft,
                "Unauthorized"
            );
        });
        it("Should correctly show active mint", async function () {
            const { nft } = await loadFixture(deployFixture);
            expect(await nft.isInitialMintActive()).to.eq(false);
            await time.increaseTo(MINT_START);
            expect(await nft.isInitialMintActive()).to.eq(true);
            await time.increase(86400);
            expect(await nft.isInitialMintActive()).to.eq(true);
            await time.increaseTo(MINT_END);
            expect(await nft.isInitialMintActive()).to.eq(false);
        });
    });
    describe("Main Mint with X28", function () {
        it("Should revert zero mint", async function () {
            const { nft, user } = await loadFixture(mintStartFixture);
            await expect(nft.connect(user).mintWithX28([])).to.be.revertedWithCustomError(nft, "ZeroInput");
        });
        it("Should mint 1 tier 1 NFT", async function () {
            const { nft, user, x28, token } = await loadFixture(mintStartFixture);
            const tiers = [1];
            const totalPrice = getTotalPrice(tiers);
            await expect(nft.connect(user).mintWithX28(tiers)).to.changeTokenBalances(x28, [token, user], [totalPrice, -totalPrice]);
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, x28, token } = await loadFixture(mintStartFixture);
            const tiers = createRandomTierArray(10);
            const totalPrice = getTotalPrice(tiers);
            await expect(nft.connect(user).mintWithX28(tiers)).to.changeTokenBalances(x28, [token, user], [totalPrice, -totalPrice]);
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            let totalMultipliers = 0n;
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                totalMultipliers += multiplier;
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(i + 1)).to.eq(ethers.ZeroAddress);
            }
            expect(await nft.totalMultipliers()).to.eq(totalMultipliers);
        });
    });
    describe("Mint with TitanX", function () {
        it("Should revert zero mint", async function () {
            const { nft, user } = await loadFixture(mintStartFixture);
            await expect(nft.connect(user).mintWithTitanX([])).to.be.revertedWithCustomError(nft, "ZeroInput");
        });
        it("Should mint 1 tier 1 NFT", async function () {
            const { nft, user, titanX, token } = await loadFixture(mintStartFixture);
            const tiers = [1];
            const totalPrice = getTotalPrice(tiers);
            await expect(nft.connect(user).mintWithTitanX(tiers)).to.changeTokenBalances(titanX, [token, user], [totalPrice, -totalPrice]);
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, titanX, token } = await loadFixture(mintStartFixture);
            const tiers = createRandomTierArray(10);
            const totalPrice = getTotalPrice(tiers);
            await expect(nft.connect(user).mintWithTitanX(tiers)).to.changeTokenBalances(titanX, [token, user], [totalPrice, -totalPrice]);
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
    });
    describe("Mint with ETH", function () {
        it("Should revert zero mint", async function () {
            const { nft, user } = await loadFixture(mintStartFixture);
            await expect(nft.connect(user).mintWithEth([], await getDeadline())).to.be.revertedWithCustomError(nft, "ZeroInput");
        });
        it("Should revert on insufficient sent", async function () {
            const { nft, user } = await loadFixture(mintStartFixture);
            await expect(nft.connect(user).mintWithEth([1], await getDeadline())).to.be.reverted;
        });
        it("Should mint 1 tier 1 NFT", async function () {
            const { nft, user, titanX, token, weth } = await loadFixture(mintStartFixture);
            const tiers = [1];
            const totalPrice = getTotalPrice(tiers);
            const amountInEth = await getQuoteExactOutputSingle(WETH_ADDRESS, TITANX_ADDRESS, totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountInEth);
            await expect(nft.connect(user).mintWithEth(tiers, await getDeadline(), { value: maxAmountIn })).to.changeTokenBalances(
                titanX,
                [token, user],
                [totalPrice, 0]
            );
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await weth.balanceOf(user)).to.eq(maxAmountIn - amountInEth);
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, titanX, token } = await loadFixture(mintStartFixture);
            const tiers = createRandomTierArray(10);
            const totalPrice = getTotalPrice(tiers);
            const amountInEth = await getQuoteExactOutputSingle(WETH_ADDRESS, TITANX_ADDRESS, totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountInEth);
            await expect(nft.connect(user).mintWithEth(tiers, await getDeadline(), { value: maxAmountIn })).to.changeTokenBalances(
                titanX,
                [token, user],
                [totalPrice, 0]
            );
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
    });
    describe("Post-Mint with MZI", function () {
        it("Should revert zero input", async function () {
            const { nft, user } = await loadFixture(postMintFixture);
            await expect(nft.connect(user).mainMintWithMzi([])).to.be.revertedWithCustomError(nft, "ZeroInput");
        });
        it("Should revert normal mints", async function () {
            const { nft, user } = await loadFixture(postMintFixture);
            await expect(nft.connect(user).mintWithX28([1])).to.be.revertedWithCustomError(nft, "MintInactive");
            await expect(nft.connect(user).mintWithTitanX([1])).to.be.revertedWithCustomError(nft, "MintInactive");
            await expect(nft.connect(user).mintWithEth([1], await getDeadline())).to.be.revertedWithCustomError(nft, "MintInactive");
        });
        it("Should mint 1 tier 1 NFT", async function () {
            const { nft, user, token } = await loadFixture(postMintFixture);
            const tiers = [1];
            const totalPrice = getTotalPrice(tiers);
            const startToken = Number((await nft.totalSupply()) + (await nft.totalBurned()));
            await expect(nft.connect(user).mainMintWithMzi(tiers)).to.changeTokenBalances(token, [nft, user], [totalPrice, -totalPrice]);
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(startToken + i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(startToken + i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(startToken + i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(startToken + i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(startToken + i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(startToken + i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, token } = await loadFixture(postMintFixture);
            const tiers = createRandomTierArray(10, 5);
            const totalPrice = getTotalPrice(tiers);
            const startToken = Number((await nft.totalSupply()) + (await nft.totalBurned()));
            await expect(nft.connect(user).mainMintWithMzi(tiers)).to.changeTokenBalances(token, [nft, user], [totalPrice, -totalPrice]);
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            let totalMultipliers = 0n;
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                totalMultipliers += multiplier;
                expect(await nft.getNftTier(startToken + i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(startToken + i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(startToken + i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(startToken + i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(startToken + i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(startToken + i + 1)).to.eq(ethers.ZeroAddress);
            }
            expect(await nft.totalMultipliers()).to.eq(totalMultipliers);
        });
    });
    describe("Post-Mint with X28", function () {
        it("Should revert zero input", async function () {
            const { nft, user } = await loadFixture(postMintFixture);
            await expect(nft.connect(user).mainMintWithX28([], 0, await getDeadline())).to.be.revertedWithCustomError(nft, "ZeroInput");
        });
        it("Should mint 1 tier 1 NFT", async function () {
            const { nft, user, token, x28 } = await loadFixture(postMintFixture);
            const tiers = [1];
            const totalPrice = getTotalPrice(tiers);
            const startToken = Number((await nft.totalSupply()) + (await nft.totalBurned()));
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            const snaphot = await makeSnapshot();
            await expect(nft.connect(user).mainMintWithX28(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                token,
                [nft, user],
                [totalPrice, 0]
            );
            await revertSnaphsot(snaphot);
            await expect(nft.connect(user).mainMintWithX28(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                x28,
                [nft, user],
                [0, -amountIn]
            );
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(startToken + i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(startToken + i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(startToken + i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(startToken + i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(startToken + i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(startToken + i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, token, x28 } = await loadFixture(postMintFixture);
            const tiers = createRandomTierArray(3);
            const totalPrice = getTotalPrice(tiers);
            const startToken = Number((await nft.totalSupply()) + (await nft.totalBurned()));
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            const snaphot = await makeSnapshot();
            await expect(nft.connect(user).mainMintWithX28(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                token,
                [nft, user],
                [totalPrice, 0]
            );
            await revertSnaphsot(snaphot);
            await expect(nft.connect(user).mainMintWithX28(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                x28,
                [nft, user],
                [0, -amountIn]
            );
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            let totalMultipliers = 0n;
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                totalMultipliers += multiplier;
                expect(await nft.getNftTier(startToken + i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(startToken + i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(startToken + i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(startToken + i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(startToken + i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(startToken + i + 1)).to.eq(ethers.ZeroAddress);
            }
            expect(await nft.totalMultipliers()).to.eq(totalMultipliers);
        });
    });
    describe("Post-Mint with TitanX", function () {
        it("Should revert zero input", async function () {
            const { nft, user } = await loadFixture(postMintFixture);
            await expect(nft.connect(user).mainMintWithTitanX([], 0, await getDeadline())).to.be.revertedWithCustomError(nft, "ZeroInput");
        });
        it("Should mint 1 tier 1 NFT", async function () {
            const { nft, user, token, x28, titanX } = await loadFixture(postMintFixture);
            const tiers = [1];
            const totalPrice = getTotalPrice(tiers);
            const startToken = Number((await nft.totalSupply()) + (await nft.totalBurned()));
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            let snaphot = await makeSnapshot();
            await expect(nft.connect(user).mainMintWithTitanX(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                token,
                [nft, user],
                [totalPrice, 0]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(nft.connect(user).mainMintWithTitanX(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                titanX,
                [nft, user],
                [0, -maxAmountIn]
            );
            await revertSnaphsot(snaphot);
            await expect(nft.connect(user).mainMintWithTitanX(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                x28,
                [nft, user],
                [0, maxAmountIn - amountIn]
            );
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(startToken + i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(startToken + i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(startToken + i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(startToken + i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(startToken + i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(startToken + i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, token, x28 } = await loadFixture(postMintFixture);
            const tiers = createRandomTierArray(3);
            const totalPrice = getTotalPrice(tiers);
            const startToken = Number((await nft.totalSupply()) + (await nft.totalBurned()));
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            const snaphot = await makeSnapshot();
            await expect(nft.connect(user).mainMintWithTitanX(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                token,
                [nft, user],
                [totalPrice, 0]
            );
            await revertSnaphsot(snaphot);
            await expect(nft.connect(user).mainMintWithTitanX(tiers, maxAmountIn, await getDeadline())).to.changeTokenBalances(
                x28,
                [nft, user],
                [0, maxAmountIn - amountIn]
            );
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            let totalMultipliers = 0n;
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                totalMultipliers += multiplier;
                expect(await nft.getNftTier(startToken + i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(startToken + i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(startToken + i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(startToken + i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(startToken + i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(startToken + i + 1)).to.eq(ethers.ZeroAddress);
            }
            expect(await nft.totalMultipliers()).to.eq(totalMultipliers);
        });
    });
    describe("Post-Mint with Ethereum", function () {
        it("Should revert zero input", async function () {
            const { nft, user } = await loadFixture(postMintFixture);
            await expect(nft.connect(user).mainMintWithEth([], 1000n, await getDeadline(), { value: ethers.parseEther("1") })).to.be.reverted;
        });
        it("Should mint 1 tier 1 NFT", async function () {
            const { nft, user, token, x28, titanX, weth } = await loadFixture(postMintFixture);
            const tiers = [1];
            const totalPrice = getTotalPrice(tiers);
            const startToken = Number((await nft.totalSupply()) + (await nft.totalBurned()));
            const amountInX28 = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountInX28 = applyMaxAmountSlippage(amountInX28);
            const amountInEth = await getQuoteExactOutputSingle(WETH_ADDRESS, TITANX_ADDRESS, maxAmountInX28);
            const maxAmountInEth = applyMaxAmountSlippage(amountInEth);
            let snaphot = await makeSnapshot();
            await expect(nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: amountInEth - 100000000n })).to.be
                .reverted;
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeTokenBalances(token, [nft, user], [totalPrice, 0]);
            snaphot = await revertSnaphsot(snaphot);
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeEtherBalances([nft, user], [0, -maxAmountInEth]);
            snaphot = await revertSnaphsot(snaphot);
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeTokenBalances(weth, [nft, user], [0, maxAmountInEth - amountInEth]);
            snaphot = await revertSnaphsot(snaphot);
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeTokenBalances(titanX, [nft, user], [0, 0]);
            await revertSnaphsot(snaphot);
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeTokenBalances(x28, [nft, user], [0, maxAmountInX28 - amountInX28]);
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                expect(await nft.getNftTier(startToken + i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(startToken + i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(startToken + i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(startToken + i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(startToken + i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(startToken + i + 1)).to.eq(ethers.ZeroAddress);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, token, x28, weth, titanX } = await loadFixture(postMintFixture);
            const tiers = createRandomTierArray(3, 5);
            const totalPrice = getTotalPrice(tiers);
            const startToken = Number((await nft.totalSupply()) + (await nft.totalBurned()));
            const amountInX28 = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountInX28 = applyMaxAmountSlippage(amountInX28);
            const amountInEth = await getQuoteExactOutputSingle(WETH_ADDRESS, TITANX_ADDRESS, maxAmountInX28);
            const maxAmountInEth = applyMaxAmountSlippage(amountInEth);
            let snaphot = await makeSnapshot();
            await expect(nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: amountInEth - 100000000n })).to.be
                .reverted;
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeTokenBalances(token, [nft, user], [totalPrice, 0]);
            snaphot = await revertSnaphsot(snaphot);
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeEtherBalances([nft, user], [0, -maxAmountInEth]);
            snaphot = await revertSnaphsot(snaphot);
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeTokenBalances(weth, [nft, user], [0, maxAmountInEth - amountInEth]);
            snaphot = await revertSnaphsot(snaphot);
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeTokenBalances(titanX, [nft, user], [0, 0]);
            await revertSnaphsot(snaphot);
            await expect(
                nft.connect(user).mainMintWithEth(tiers, maxAmountInX28, await getDeadline(), { value: maxAmountInEth })
            ).to.changeTokenBalances(x28, [nft, user], [0, maxAmountInX28 - amountInX28]);
            const mintT = await time.latest();
            const currentCycle = await nft.currentCycle();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            let totalMultipliers = 0n;
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                const multiplier = getTierMultiplier(tier);
                totalMultipliers += multiplier;
                expect(await nft.getNftTier(startToken + i + 1)).to.eq(tier);
                expect(await nft.getNftMintTime(startToken + i + 1)).to.eq(mintT);
                expect(await nft.getNftMultiplier(startToken + i + 1)).to.eq(multiplier);
                expect(await nft.getNftMintCycle(startToken + i + 1)).to.eq(currentCycle);
                expect(await nft.getNftBurnCycle(startToken + i + 1)).to.eq(0);
                expect(await nft.getNftBurnAddress(startToken + i + 1)).to.eq(ethers.ZeroAddress);
            }
            expect(await nft.totalMultipliers()).to.eq(totalMultipliers);
        });
    });

    describe("Backing Claims", function () {
        it("Should revert zero input", async function () {
            const { nft, user } = await loadFixture(mintStartFixture);
            await expect(nft.connect(user).redeem([])).to.be.revertedWithCustomError(nft, "ZeroInput");
        });
        it("Should revert non existent", async function () {
            const { nft, user } = await loadFixture(mintStartFixture);
            await expect(nft.connect(user).redeem([1])).to.be.revertedWithCustomError(nft, "OwnerQueryForNonexistentToken");
        });
        it("Should revert wrong owner", async function () {
            const { nft, user2 } = await loadFixture(lpDeployedFixture);
            await expect(nft.connect(user2).redeem([1])).to.be.revertedWithCustomError(nft, "Unauthorized");
        });
        it("Should correctly redeem multiple nfts", async function () {
            const { nft, user, mintTimestamp, token, hoard } = await loadFixture(lpDeployedFixture);
            const tokenIds = [1, 2, 3];
            const lockAmount = getTotalPrice([8, 8, 8]);
            const currentCycle = await nft.currentCycle();
            const previousBalance = await nft.balanceOf(user);
            const due = applyPercentage(lockAmount, 55);
            const userAmount = lockAmount - due;
            await time.increaseTo(mintTimestamp + DAY + 100);
            await expect(nft.connect(user).redeem(tokenIds)).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
            expect(await nft.balanceOf(user)).to.eq(Number(previousBalance) - tokenIds.length);
            expect(await nft.balanceOf(nft)).to.eq(0);
            expect(await nft.totalBurned()).to.eq(tokenIds.length);
            for (let i = 0; i < tokenIds.length; i++) {
                const tokenId = tokenIds[i];
                expect(await nft.getNftBurnCycle(tokenId)).to.eq(currentCycle);
                expect(await nft.getNftBurnAddress(tokenId)).to.eq(user);
            }
        });
        it("Should correctly redeem multiple nfts and burn serpent", async function () {
            const { nft, user, mintTimestamp, token, hoard, owner } = await loadFixture(lpDeployedFixture);
            await nft.connect(owner).setSerpentDueStatus(2);
            const tokenIds = [1, 2, 3];
            const currentCycle = await nft.currentCycle();
            const lockAmount = getTotalPrice([8, 8, 8]);
            const previousBalance = await nft.balanceOf(user);
            const due = applyPercentage(lockAmount, 55);
            const userAmount = lockAmount - due;
            await time.increaseTo(mintTimestamp + DAY + 100);
            await expect(nft.connect(user).redeem(tokenIds)).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, 0]);
            expect(await token.totalBurned()).to.eq(due);
            expect(await nft.balanceOf(user)).to.eq(Number(previousBalance) - tokenIds.length);
            expect(await nft.balanceOf(nft)).to.eq(0);
            expect(await nft.totalBurned()).to.eq(tokenIds.length);
            for (let i = 0; i < tokenIds.length; i++) {
                const tokenId = tokenIds[i];
                expect(await nft.getNftBurnCycle(tokenId)).to.eq(currentCycle);
                expect(await nft.getNftBurnAddress(tokenId)).to.eq(user);
            }
        });
        it("Should correctly calculate Serpent's Due on first minted token", async function () {
            const { nft, token, hoard, user, mintTimestamp } = await loadFixture(lpDeployedFixture);
            const tokenId = 1;
            const tier = await nft.getNftTier(tokenId);
            const lockAmount = getTotalPrice([Number(tier)]);
            expect(await nft.getNftMintTime(tokenId)).to.eq(mintTimestamp);
            await nft.connect(user).setApprovalForAll(nft, true);
            let snaphot = await makeSnapshot();
            /// first day - revert
            await expect(nft.connect(user).redeem([tokenId])).to.be.revertedWithCustomError(nft, "Cooldown");
            await time.increaseTo(mintTimestamp + DAY - 100);
            await expect(nft.connect(user).redeem([tokenId])).to.be.revertedWithCustomError(nft, "Cooldown");
            {
                /// second day - 55 %
                await time.increaseTo(mintTimestamp + DAY);
                const due = applyPercentage(lockAmount, 55);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                snaphot = await revertSnaphsot(snaphot);
            }
            {
                /// day 11 - 37 %
                await time.increaseTo(mintTimestamp + DAY * 10);
                const due = applyPercentage(lockAmount, 37);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                snaphot = await revertSnaphsot(snaphot);
            }
            {
                /// day 27 - 5 %
                await time.increaseTo(mintTimestamp + DAY * 26);
                const due = applyPercentage(lockAmount, 5);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                snaphot = await revertSnaphsot(snaphot);
            }
            {
                /// day 28 - 3 %
                await time.increaseTo(mintTimestamp + DAY * 27);
                const due = applyPercentage(lockAmount, 3);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                snaphot = await revertSnaphsot(snaphot);
            }
            {
                /// day 30 - 3 %
                await time.increaseTo(mintTimestamp + DAY * 29);
                const due = applyPercentage(lockAmount, 3);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
            }
        });
        it("Should correctly calculate Serpent's Due on last minted token", async function () {
            const { nft, token, hoard, user } = await loadFixture(lpDeployedFixture);
            await time.increaseTo(MINT_END - 2);
            await nft.connect(user).mintWithTitanX([1]);
            const mintTimestamp = await time.latest();
            const tokenId = await nft.totalSupply();
            const tier = await nft.getNftTier(tokenId);
            const lockAmount = getTotalPrice([Number(tier)]);
            expect(await nft.getNftMintTime(tokenId)).to.eq(mintTimestamp);
            await nft.connect(user).setApprovalForAll(nft, true);
            let snaphot = await makeSnapshot();
            /// first day - revert
            await expect(nft.connect(user).redeem([tokenId])).to.be.revertedWithCustomError(nft, "Cooldown");
            await time.increaseTo(mintTimestamp + DAY - 100);
            await expect(nft.connect(user).redeem([tokenId])).to.be.revertedWithCustomError(nft, "Cooldown");
            {
                /// second day - 55 %
                await time.increaseTo(mintTimestamp + DAY);
                const due = applyPercentage(lockAmount, 55);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                snaphot = await revertSnaphsot(snaphot);
            }
            {
                /// day 11 - 37 %
                await time.increaseTo(mintTimestamp + DAY * 10);
                const due = applyPercentage(lockAmount, 37);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                snaphot = await revertSnaphsot(snaphot);
            }
            {
                /// day 27 - 5 %
                await time.increaseTo(mintTimestamp + DAY * 26);
                const due = applyPercentage(lockAmount, 5);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                snaphot = await revertSnaphsot(snaphot);
            }
            {
                /// day 28 - 3 %
                await time.increaseTo(mintTimestamp + DAY * 27);
                const due = applyPercentage(lockAmount, 3);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                snaphot = await revertSnaphsot(snaphot);
            }
            {
                /// day 30 - 3 %
                await time.increaseTo(mintTimestamp + DAY * 29);
                const due = applyPercentage(lockAmount, 3);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).redeem([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
            }
        });
    });
});
