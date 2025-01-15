import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { deployFixture, firstCycleClaimFixture, firstRewardCycleFixture, rewardsFundedFixture, twoCycleClaimFixture } from "../config/fixtures";
import { MINT_END, REWARD_START, X28_ADDRESS } from "../config/constants";
import { applyBPS, applyMaxAmountSlippage, getDeadline, getQuoteExactOutputSingle, getTotalPrice, passDays } from "../config/utils";

describe("MIZUCHI PAYOUT POOL", function () {
    describe("Deployment && Errors", function () {
        it("Should set correct addresses on deploy", async function () {
            const { rewards, token, nft, owner } = await loadFixture(deployFixture);
            expect(await rewards.owner()).to.eq(owner);
            expect(await rewards.MIZUCHI()).to.eq(token);
            expect(await rewards.MIZUCHI_NFT()).to.eq(nft);
        });
        it("Should revert on cooldown", async function () {
            const { rewards, user } = await loadFixture(deployFixture);
            await expect(rewards.connect(user).updateCycle()).to.be.revertedWithCustomError(rewards, "Cooldown");
        });
    });
    describe("Cycle updates", function () {
        it("Should revert on insufficient balance", async function () {
            const { rewards, balance, owner, user } = await loadFixture(rewardsFundedFixture);
            await expect(rewards.connect(user).updateCycle()).to.be.revertedWithCustomError(rewards, "Cooldown");
            await rewards.connect(owner).setMinCyclePool(balance + 1n);
            await time.increaseTo(REWARD_START);
            await expect(rewards.connect(user).updateCycle()).to.be.revertedWithCustomError(rewards, "InsufficientBalance");
        });
        it("Should update cycle", async function () {
            const { token, nft, rewards, balance, incentiveFeeBPS, user } = await loadFixture(firstRewardCycleFixture);
            const totalPool = await rewards.getRewardPool();
            expect(totalPool).to.eq(balance);
            const incentive = applyBPS(totalPool, incentiveFeeBPS);
            const rewardPool = totalPool - incentive;
            const totalMultipliers = await nft.totalMultipliers();
            const currentCycle = await nft.currentCycle();
            await expect(rewards.connect(user).updateCycle()).to.changeTokenBalances(token, [rewards, user], [-incentive, incentive]);
            expect(await rewards.tokensPerMultiplier(currentCycle)).to.eq(rewardPool / totalMultipliers);
            expect(await nft.currentCycle()).to.eq(currentCycle + 1n);
            await expect(rewards.connect(user).updateCycle()).to.be.revertedWithCustomError(rewards, "Cooldown");
            expect(await rewards.getRewardPool()).to.approximately(0, applyBPS(rewardPool, 1));
        });
    });
    describe("Rewards", function () {
        it("Should revert on no cycles", async function () {
            const { rewards, user } = await loadFixture(firstRewardCycleFixture);
            await expect(rewards.connect(user).batchClaimRewards([1])).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
        });
        it("Should revert on wrong user", async function () {
            const { rewards, user2, nft } = await loadFixture(firstCycleClaimFixture);
            await expect(rewards.connect(user2).batchClaimRewards([1])).to.be.revertedWithCustomError(nft, "Unauthorized");
            await expect(rewards.connect(user2).claimRewards(1)).to.be.revertedWithCustomError(nft, "Unauthorized");
        });
        it("Should calculate and distribute rewards correctly - single", async function () {
            const { rewards, user, nft, token } = await loadFixture(firstCycleClaimFixture);
            const previousRewardPool = await rewards.getRewardPool();
            const [availability, amount] = await rewards.getRewards([1], user);
            expect(availability[0]).to.eq(true);
            const multiplier = await nft.getNftMultiplier(1);
            expect((await rewards.tokensPerMultiplier(1)) * multiplier).to.eq(amount);
            await expect(rewards.connect(user).claimRewards(1)).to.changeTokenBalances(token, [rewards, user], [-amount, amount]);
            expect(await rewards.totalRewadsPaid()).to.eq(amount);
            expect(await rewards.totalClaimed(user)).to.eq(amount);
            expect(await rewards.lastClaimed(1)).to.eq(await nft.currentCycle());
            expect(await rewards.getRewardPool()).to.eq(previousRewardPool);
            await expect(rewards.connect(user).claimRewards(1)).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
            const [availability2, amount2] = await rewards.getRewards([1], user);
            expect(availability2[0]).to.eq(false);
            expect(amount2).to.eq(0);
        });
        it("Should calculate and distribute rewards correctly", async function () {
            const { rewards, user, nft, token } = await loadFixture(firstCycleClaimFixture);
            const previousRewardPool = await rewards.getRewardPool();
            const [availability, amount] = await rewards.getRewards([1], user);
            expect(availability[0]).to.eq(true);
            const multiplier = await nft.getNftMultiplier(1);
            expect((await rewards.tokensPerMultiplier(1)) * multiplier).to.eq(amount);
            await expect(rewards.connect(user).batchClaimRewards([1])).to.changeTokenBalances(token, [rewards, user], [-amount, amount]);
            expect(await rewards.totalRewadsPaid()).to.eq(amount);
            expect(await rewards.totalClaimed(user)).to.eq(amount);
            expect(await rewards.lastClaimed(1)).to.eq(await nft.currentCycle());
            expect(await rewards.getRewardPool()).to.eq(previousRewardPool);
            await expect(rewards.connect(user).batchClaimRewards([1])).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
            await expect(rewards.connect(user).claimRewards(1)).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
            const [availability2, amount2] = await rewards.getRewards([1], user);
            expect(availability2[0]).to.eq(false);
            expect(amount2).to.eq(0);
        });
        it("Should calculate and distribute rewards correctly on multiple tokens", async function () {
            const { rewards, user, nft, token } = await loadFixture(firstCycleClaimFixture);
            const [availability, amount] = await rewards.getRewards([1, 2, 3], user);
            const multiplier = await nft.getNftMultiplier(1);
            const previousRewardPool = await rewards.getRewardPool();
            expect((await rewards.tokensPerMultiplier(1)) * multiplier * 3n).to.eq(amount);
            await expect(rewards.connect(user).batchClaimRewards([1, 2, 3])).to.changeTokenBalances(token, [rewards, user], [-amount, amount]);
            expect(await rewards.totalRewadsPaid()).to.eq(amount);
            expect(await rewards.totalClaimed(user)).to.eq(amount);
            expect(await rewards.lastClaimed(1)).to.eq(await nft.currentCycle());
            expect(await rewards.getRewardPool()).to.eq(previousRewardPool);
            await expect(rewards.connect(user).batchClaimRewards([1, 2, 3])).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
            const [availability2, amount2] = await rewards.getRewards([1, 2, 3], user);
            expect(availability2).to.eql([false, false, false]);
            expect(amount2).to.eq(0);
        });
        it("Should correctly claim second cycle", async function () {
            const { rewards, token, user, nft } = await loadFixture(twoCycleClaimFixture);
            const previousPaid = await rewards.totalRewadsPaid();
            const previousClaimed = await rewards.totalClaimed(user);
            const cycle2Rewards = await rewards.tokensPerMultiplier(2);
            const cycle1Rewards = await rewards.tokensPerMultiplier(1);
            const [availability, amount] = await rewards.getRewards([1], user);
            expect(availability[0]).to.eq(true);
            const multiplier = await nft.getNftMultiplier(1);
            const previousRewardPool = await rewards.getRewardPool();
            expect((cycle2Rewards - cycle1Rewards) * multiplier).to.eq(amount);
            await expect(rewards.connect(user).batchClaimRewards([1])).to.changeTokenBalances(token, [rewards, user], [-amount, amount]);
            expect(await rewards.totalRewadsPaid()).to.eq(previousPaid + amount);
            expect(await rewards.totalClaimed(user)).to.eq(previousClaimed + amount);
            expect(await rewards.getRewardPool()).to.eq(previousRewardPool);
            await expect(rewards.connect(user).batchClaimRewards([1])).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
            const [availability2, rewards2] = await rewards.getRewards([1], user);
            expect(availability2[0]).to.eq(false);
            expect(rewards2).to.eq(0);
        });
        it("Should correctly handle burn after claim", async function () {
            const { rewards, nft, user, user2 } = await loadFixture(twoCycleClaimFixture);
            const [availability, amount] = await rewards.getRewards([2], user);
            expect(availability[0]).to.eq(false);
            expect(amount).to.eq(0);
            await expect(rewards.connect(user).batchClaimRewards([2])).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
            await expect(rewards.connect(user2).batchClaimRewards([2])).to.be.revertedWithCustomError(nft, "Unauthorized");
        });
        it("Should claim rewards of the burned token", async function () {
            const { rewards, user, nft, token, user2 } = await loadFixture(twoCycleClaimFixture);
            const cycle2Rewards = await rewards.tokensPerMultiplier(1);
            const multiplier = await nft.getNftMultiplier(3);
            const [availability, amount] = await rewards.getRewards([3], user);
            expect(availability[0]).to.eq(true);
            expect(amount).to.eq(cycle2Rewards * multiplier);
            await expect(rewards.connect(user2).batchClaimRewards([3])).to.be.revertedWithCustomError(nft, "Unauthorized");
            await expect(rewards.connect(user).batchClaimRewards([3])).to.changeTokenBalances(token, [rewards, user], [-amount, amount]);
            await expect(rewards.connect(user).batchClaimRewards([3])).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
        });
        it("Should correctly claim rewards on newly minted tokens", async function () {
            const { rewards, user, nft, token } = await loadFixture(firstCycleClaimFixture);
            const tiers = [1];
            const totalPrice = getTotalPrice(tiers);
            const amountIn = await getQuoteExactOutputSingle(X28_ADDRESS, token.target.toString(), totalPrice);
            const maxAmountIn = applyMaxAmountSlippage(amountIn);
            await nft.connect(user).mainMintWithX28(tiers, maxAmountIn, await getDeadline());
            const tokenIds = await nft.tokenIdsOf(user, 1, 10000);
            const newTokenId = tokenIds[tokenIds.length - 1];
            {
                const [availability, amount] = await rewards.getRewards([newTokenId], user);
                expect(availability[0]).to.eq(false);
                expect(amount).to.eq(0);
            }
            await expect(rewards.connect(user).batchClaimRewards([newTokenId])).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
            await passDays(8);
            await nft.connect(user).redeem([2, 3]);
            const updatedBalance = await token.balanceOf(user);
            await token.connect(user).transfer(rewards, updatedBalance);
            await rewards.updateCycle();
            const cycle1Rewards = await rewards.tokensPerMultiplier(1);
            const cycle2Rewards = await rewards.tokensPerMultiplier(2);
            const multiplier = await nft.getNftMultiplier(newTokenId);
            const [availability, amount] = await rewards.getRewards([newTokenId], user);
            expect(availability[0]).to.eq(true);
            expect(amount).to.eq((cycle2Rewards - cycle1Rewards) * multiplier);
            await expect(rewards.connect(user).batchClaimRewards([newTokenId])).to.changeTokenBalances(token, [rewards, user], [-amount, amount]);
            await expect(rewards.connect(user).batchClaimRewards([newTokenId])).to.be.revertedWithCustomError(rewards, "NoCyclesAvailable");
        });
    });
});
