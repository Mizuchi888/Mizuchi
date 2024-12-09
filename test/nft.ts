import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers, network } from "hardhat";

import { deployFixture, lpDeployedFixture, mintStartFixture, withdrawalsFixture } from "../config/fixtures";
import { DAY, MINT_END, MINT_START, SERPENT_DUE_DEFAULT, TITANX_ADDRESS, WETH_ADDRESS, X28_ADDRESS } from "../config/constants";
import {
    applyMaxAmountSlippage,
    applyPercentage,
    createRandomTierArray,
    getDeadline,
    getQuoteExactOutputSingle,
    getTotalPrice,
    passDays,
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
            expect(await nft.isMintActive()).to.eq(false);
            await time.increaseTo(MINT_START);
            expect(await nft.isMintActive()).to.eq(true);
            await time.increase(86400);
            expect(await nft.isMintActive()).to.eq(true);
            await time.increaseTo(MINT_END);
            expect(await nft.isMintActive()).to.eq(false);
        });
    });
    describe("Mint with X28", function () {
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
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getMintTime(i + 1)).to.eq(mintT);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, x28, token } = await loadFixture(mintStartFixture);
            const tiers = createRandomTierArray(10);
            const totalPrice = getTotalPrice(tiers);
            await expect(nft.connect(user).mintWithX28(tiers)).to.changeTokenBalances(x28, [token, user], [totalPrice, -totalPrice]);
            const mintT = await time.latest();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getMintTime(i + 1)).to.eq(mintT);
            }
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
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getMintTime(i + 1)).to.eq(mintT);
            }
        });
        it("Should mint random NFTs", async function () {
            const { nft, user, titanX, token } = await loadFixture(mintStartFixture);
            const tiers = createRandomTierArray(10);
            const totalPrice = getTotalPrice(tiers);
            await expect(nft.connect(user).mintWithTitanX(tiers)).to.changeTokenBalances(titanX, [token, user], [totalPrice, -totalPrice]);
            const mintT = await time.latest();
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getMintTime(i + 1)).to.eq(mintT);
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
            expect(await weth.balanceOf(user)).to.eq(maxAmountIn - amountInEth);
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getMintTime(i + 1)).to.eq(mintT);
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
            expect(await token.balanceOf(nft)).to.eq(totalPrice);
            expect(await nft.balanceOf(user)).to.eq(tiers.length);
            for (let i = 0; i < tiers.length; i++) {
                const tier = tiers[i];
                expect(await nft.getNftTier(i + 1)).to.eq(tier);
                expect(await nft.getMintTime(i + 1)).to.eq(mintT);
            }
        });
    });
    describe("Deposits", function () {
        it("Should revert zero input", async function () {
            const { nft, user } = await loadFixture(mintStartFixture);
            await expect(nft.connect(user).deposit([])).to.be.revertedWithCustomError(nft, "ZeroInput");
        });
        it("Should revert non existent", async function () {
            const { nft, user } = await loadFixture(mintStartFixture);
            await expect(nft.connect(user).deposit([1])).to.be.revertedWithCustomError(nft, "OwnerQueryForNonexistentToken");
        });
        it("Should revert wrong owner", async function () {
            const { nft, user2 } = await loadFixture(lpDeployedFixture);
            await expect(nft.connect(user2).deposit([1])).to.be.revertedWithCustomError(nft, "Unauthorized");
        });
        it("Should correctly deposit multiple nfts", async function () {
            const { nft, user, mintTimestamp, token, hoard } = await loadFixture(lpDeployedFixture);
            await nft.connect(user).setApprovalForAll(nft, true);
            const tokenIds = [1, 2, 3];
            const lockAmount = getTotalPrice([8, 8, 8]);
            const previousBalance = await nft.balanceOf(user);
            const due = applyPercentage(lockAmount, 55);
            const userAmount = lockAmount - due;
            await time.increaseTo(mintTimestamp + DAY + 100);
            await expect(nft.connect(user).deposit(tokenIds)).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
            expect(await nft.balanceOf(user)).to.eq(Number(previousBalance) - tokenIds.length);
            expect(await nft.balanceOf(nft)).to.eq(tokenIds.length);
            for (let i = 0; i < tokenIds.length; i++) {
                const tokenId = tokenIds[i];
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
                expect(await nft.ownerOf(tokenId)).to.eq(nft);
            }
        });
        it("Should correctly calculate Serpent's Due on first minted token", async function () {
            const { nft, token, hoard, user, mintTimestamp } = await loadFixture(lpDeployedFixture);
            const tokenId = 1;
            const tier = await nft.getNftTier(tokenId);
            const lockAmount = getTotalPrice([Number(tier)]);
            expect(await nft.getMintTime(tokenId)).to.eq(mintTimestamp);
            await nft.connect(user).setApprovalForAll(nft, true);
            let snaphot = await network.provider.send("evm_snapshot");
            /// first day - revert
            await expect(nft.connect(user).deposit([tokenId])).to.be.revertedWithCustomError(nft, "Cooldown");
            await time.increaseTo(mintTimestamp + DAY - 100);
            await expect(nft.connect(user).deposit([tokenId])).to.be.revertedWithCustomError(nft, "Cooldown");
            {
                /// second day - 55 %
                await time.increaseTo(mintTimestamp + DAY);
                const due = applyPercentage(lockAmount, 55);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
                await network.provider.send("evm_revert", [snaphot]);
                snaphot = await network.provider.send("evm_snapshot");
            }
            {
                /// day 11 - 37 %
                await time.increaseTo(mintTimestamp + DAY * 10);
                const due = applyPercentage(lockAmount, 37);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
                await network.provider.send("evm_revert", [snaphot]);
                snaphot = await network.provider.send("evm_snapshot");
            }
            {
                /// day 27 - 5 %
                await time.increaseTo(mintTimestamp + DAY * 26);
                const due = applyPercentage(lockAmount, 5);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
                await network.provider.send("evm_revert", [snaphot]);
                snaphot = await network.provider.send("evm_snapshot");
            }
            {
                /// day 28 - 3 %
                await time.increaseTo(mintTimestamp + DAY * 27);
                const due = applyPercentage(lockAmount, 3);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
                await network.provider.send("evm_revert", [snaphot]);
                snaphot = await network.provider.send("evm_snapshot");
            }
            {
                /// day 30 - 3 %
                await time.increaseTo(mintTimestamp + DAY * 29);
                const due = applyPercentage(lockAmount, 3);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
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
            expect(await nft.getMintTime(tokenId)).to.eq(mintTimestamp);
            await nft.connect(user).setApprovalForAll(nft, true);
            let snaphot = await network.provider.send("evm_snapshot");
            /// first day - revert
            await expect(nft.connect(user).deposit([tokenId])).to.be.revertedWithCustomError(nft, "Cooldown");
            await time.increaseTo(mintTimestamp + DAY - 100);
            await expect(nft.connect(user).deposit([tokenId])).to.be.revertedWithCustomError(nft, "Cooldown");
            {
                /// second day - 55 %
                await time.increaseTo(mintTimestamp + DAY);
                const due = applyPercentage(lockAmount, 55);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
                await network.provider.send("evm_revert", [snaphot]);
                snaphot = await network.provider.send("evm_snapshot");
            }
            {
                /// day 11 - 37 %
                await time.increaseTo(mintTimestamp + DAY * 10);
                const due = applyPercentage(lockAmount, 37);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
                await network.provider.send("evm_revert", [snaphot]);
                snaphot = await network.provider.send("evm_snapshot");
            }
            {
                /// day 27 - 5 %
                await time.increaseTo(mintTimestamp + DAY * 26);
                const due = applyPercentage(lockAmount, 5);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(true);
                await network.provider.send("evm_revert", [snaphot]);
                snaphot = await network.provider.send("evm_snapshot");
            }
            {
                /// day 28 - 3 %
                await time.increaseTo(mintTimestamp + DAY * 27);
                const due = applyPercentage(lockAmount, 3);
                const userAmount = lockAmount - due;
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
                expect(await nft.serpentPaid(tokenId)).to.eq(false);
                await network.provider.send("evm_revert", [snaphot]);
                snaphot = await network.provider.send("evm_snapshot");
            }
            {
                /// day 30 - 3 %
                await time.increaseTo(mintTimestamp + DAY * 29);
                const due = applyPercentage(lockAmount, 3);
                const userAmount = lockAmount - due;
                expect(await nft.serpentPaid(tokenId)).to.eq(false);
                await expect(nft.connect(user).deposit([tokenId])).to.changeTokenBalances(token, [nft, user, hoard], [-lockAmount, userAmount, due]);
            }
        });
    });
    describe("Withdraws - MZI", function () {
        it("Should revert on witdrawing before end of mint", async function () {
            const { token, nft, user, user2 } = await loadFixture(lpDeployedFixture);
            await nft.connect(user).setApprovalForAll(nft, true);
            await passDays(2);
            const avaialbleNfts = [1, 2, 3, 4];
            await nft.connect(user).deposit(avaialbleNfts);
            await token.connect(user).transfer(user2, await token.balanceOf(user));
            await token.connect(user2).approve(nft, ethers.MaxUint256);
            await expect(nft.connect(user2).withdrawWithMzi([avaialbleNfts[0]])).to.be.revertedWithCustomError(nft, "MintActive");
            await expect(nft.connect(user2).withdrawWithTitanX([avaialbleNfts[0]], 0, 0)).to.be.revertedWithCustomError(nft, "MintActive");
            await expect(nft.connect(user2).withdrawWithX28([avaialbleNfts[0]], 0, 0)).to.be.revertedWithCustomError(nft, "MintActive");
        });
        it("Should withdraw after mint ended", async function () {
            const { token, nft, hoard, user2 } = await loadFixture(withdrawalsFixture);
            const lockAmount = getTotalPrice([8]);
            const serpentDue = applyPercentage(lockAmount, SERPENT_DUE_DEFAULT);
            const total = lockAmount + serpentDue;
            await expect(nft.connect(user2).withdrawWithMzi([1])).to.changeTokenBalances(
                token,
                [user2, nft, hoard],
                [-total, lockAmount, serpentDue]
            );
            expect(await nft.balanceOf(user2)).to.eq(1);
            expect(await nft.ownerOf(1)).to.eq(user2);
            expect(await nft.serpentPaid(1)).to.eq(true);
        });
        it("Should withdraw multiple after mint ended", async function () {
            const { token, nft, hoard, user2 } = await loadFixture(withdrawalsFixture);
            const lockAmount = getTotalPrice([8, 8]);
            const serpentDue = applyPercentage(lockAmount, SERPENT_DUE_DEFAULT);
            const total = lockAmount + serpentDue;
            await expect(nft.connect(user2).withdrawWithMzi([1, 2])).to.changeTokenBalances(
                token,
                [user2, nft, hoard],
                [-total, lockAmount, serpentDue]
            );
            expect(await nft.balanceOf(user2)).to.eq(2);
            expect(await nft.ownerOf(2)).to.eq(user2);
            expect(await nft.serpentPaid(2)).to.eq(true);
        });
        it("Should not apply serpent due after withdrawal", async function () {
            const { token, nft, hoard, user2 } = await loadFixture(withdrawalsFixture);
            const lockAmount = getTotalPrice([8]);
            const serpentDue = applyPercentage(lockAmount, SERPENT_DUE_DEFAULT);
            const totalPayout = lockAmount - serpentDue;
            await nft.connect(user2).withdrawWithMzi([1]);
            await nft.connect(user2).setApprovalForAll(nft, true);
            expect(Number(await nft.getMintTime(1)) + 26 * DAY).to.be.greaterThan(await time.latest());
            await expect(nft.connect(user2).deposit([1])).to.changeTokenBalances(token, [user2, nft, hoard], [totalPayout, -lockAmount, serpentDue]);
        });
    });
    describe("Withdraws - TitanX", function () {
        it("Should withdraw 1 NFT", async function () {
            const { token, nft, hoard, user, titanX, x28 } = await loadFixture(withdrawalsFixture);
            const lockAmount = getTotalPrice([8]);
            const serpentDue = applyPercentage(lockAmount, SERPENT_DUE_DEFAULT);
            const totalPrice = lockAmount + serpentDue;
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            let snaphot = await network.provider.send("evm_snapshot");
            await expect(nft.connect(user).withdrawWithTitanX([1], maxAmountIn, await getDeadline())).to.changeTokenBalances(
                token,
                [user, nft, hoard],
                [0, lockAmount, serpentDue]
            );
            expect(await nft.ownerOf(1)).to.eq(user);
            expect(await nft.serpentPaid(1)).to.eq(true);
            await network.provider.send("evm_revert", [snaphot]);
            snaphot = await network.provider.send("evm_snapshot");
            await expect(nft.connect(user).withdrawWithTitanX([1], maxAmountIn, await getDeadline())).to.changeTokenBalance(
                titanX,
                user,
                -maxAmountIn
            );
            await network.provider.send("evm_revert", [snaphot]);
            await expect(nft.connect(user).withdrawWithTitanX([1], maxAmountIn, await getDeadline())).to.changeTokenBalance(
                x28,
                user,
                maxAmountIn - amountIn
            );
        });
        it("Should withdraw multiple after mint ended", async function () {
            const { token, nft, hoard, user, titanX, tier1Nft } = await loadFixture(withdrawalsFixture);
            const lockAmount = getTotalPrice([8, 1]);
            const serpentDue = applyPercentage(lockAmount, SERPENT_DUE_DEFAULT);
            const totalPrice = lockAmount + serpentDue;
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            const snaphot = await network.provider.send("evm_snapshot");
            await expect(nft.connect(user).withdrawWithTitanX([1, tier1Nft], maxAmountIn, await getDeadline())).to.changeTokenBalances(
                token,
                [user, nft, hoard],
                [0, lockAmount, serpentDue]
            );
            expect(await nft.ownerOf(tier1Nft)).to.eq(user);
            expect(await nft.serpentPaid(tier1Nft)).to.eq(true);
            await network.provider.send("evm_revert", [snaphot]);
            await expect(nft.connect(user).withdrawWithTitanX([1, tier1Nft], maxAmountIn, await getDeadline())).to.changeTokenBalance(
                titanX,
                user,
                -maxAmountIn
            );
        });
    });
    describe("Withdraws - X28", function () {
        it("Should withdraw 1 NFT", async function () {
            const { token, nft, hoard, user, titanX, x28 } = await loadFixture(withdrawalsFixture);
            const lockAmount = getTotalPrice([8]);
            const serpentDue = applyPercentage(lockAmount, SERPENT_DUE_DEFAULT);
            const totalPrice = lockAmount + serpentDue;
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            let snaphot = await network.provider.send("evm_snapshot");
            await expect(nft.connect(user).withdrawWithX28([1], maxAmountIn, await getDeadline())).to.changeTokenBalances(
                token,
                [user, nft, hoard],
                [0, lockAmount, serpentDue]
            );
            expect(await nft.ownerOf(1)).to.eq(user);
            expect(await nft.serpentPaid(1)).to.eq(true);
            await network.provider.send("evm_revert", [snaphot]);
            await expect(nft.connect(user).withdrawWithX28([1], maxAmountIn, await getDeadline())).to.changeTokenBalance(x28, user, -amountIn);
        });
        it("Should withdraw multiple after mint ended", async function () {
            const { token, nft, hoard, user, titanX, tier1Nft } = await loadFixture(withdrawalsFixture);
            const lockAmount = getTotalPrice([8, 1]);
            const serpentDue = applyPercentage(lockAmount, SERPENT_DUE_DEFAULT);
            const totalPrice = lockAmount + serpentDue;
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            const snaphot = await network.provider.send("evm_snapshot");
            await expect(nft.connect(user).withdrawWithTitanX([1, tier1Nft], maxAmountIn, await getDeadline())).to.changeTokenBalances(
                token,
                [user, nft, hoard],
                [0, lockAmount, serpentDue]
            );
            expect(await nft.ownerOf(tier1Nft)).to.eq(user);
            expect(await nft.serpentPaid(tier1Nft)).to.eq(true);
            await network.provider.send("evm_revert", [snaphot]);
            await expect(nft.connect(user).withdrawWithTitanX([1, tier1Nft], maxAmountIn, await getDeadline())).to.changeTokenBalance(
                titanX,
                user,
                -maxAmountIn
            );
        });
    });
});
