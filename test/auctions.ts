import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { deployFixture, hoardFundedFixture, mintStartFixture, multipleDayAuctionsFixture } from "../config/fixtures";
import { applyBPS, applyPercentage, applySlippage, getDeadline, getQuoteExactInputSingle, makeSnapshot, revertSnaphsot } from "../config/utils";
import { GENESIS_PERCENT, LGNDX_BUY_BURN_PERCENT, MINT_END, MINT_START, TITANX_ADDRESS, WETH_ADDRESS } from "../config/constants";

describe("MIZUCHI AUCTIONS + HOARD", function () {
    describe("Deployment && Errors", function () {
        it("Should set correct owner", async function () {
            const { auctions, hoard, owner } = await loadFixture(deployFixture);
            expect(await auctions.owner()).to.eq(owner);
            expect(await hoard.owner()).to.eq(owner);
        });
        it("Should revert before mint has ended", async function () {
            const { auctions, hoard } = await loadFixture(deployFixture);
            await expect(hoard.fundAuction()).to.be.revertedWithCustomError(hoard, "Unauthorized");
            await expect(auctions.depositX28(1000)).to.be.revertedWithCustomError(auctions, "AuctionsInactive");
            await expect(auctions.depositEth(1000, 10, { value: 1000 })).to.be.revertedWithCustomError(auctions, "AuctionsInactive");
            await expect(auctions.depositTitanX(1000)).to.be.revertedWithCustomError(auctions, "AuctionsInactive");
            await time.increaseTo(MINT_START);
            await expect(auctions.depositX28(1000)).to.be.revertedWithCustomError(auctions, "AuctionsInactive");
            await expect(auctions.depositEth(1000, 10, { value: 1000 })).to.be.revertedWithCustomError(auctions, "AuctionsInactive");
            await expect(auctions.depositTitanX(1000)).to.be.revertedWithCustomError(auctions, "AuctionsInactive");
            await time.increaseTo(MINT_END - 2);
            await expect(auctions.depositX28(1000)).to.be.revertedWithCustomError(auctions, "AuctionsInactive");
        });
        it("Should revert on 0 input", async function () {
            const { auctions } = await loadFixture(mintStartFixture);
            await time.increaseTo(MINT_END);
            await expect(auctions.depositX28(0)).to.be.revertedWithCustomError(auctions, "ZeroInput");
            await expect(auctions.depositTitanX(0)).to.be.revertedWithCustomError(auctions, "ZeroInput");
            await expect(auctions.depositEth(0, 0)).to.be.revertedWithCustomError(auctions, "ZeroInput");
        });
        it("Should revert on no allocation", async function () {
            const { auctions, hoard } = await loadFixture(mintStartFixture);
            await time.increaseTo(MINT_END);
            await expect(auctions.depositX28(1000)).to.be.revertedWithCustomError(hoard, "NoAllocation");
        });
    });
    describe("Deposits", function () {
        it("Correctly process deposit X28", async function () {
            const { auctions, hoard, allocationBPS, balance, user, x28, token, lgndxBuyBurn, buyburn, owner } = await loadFixture(hoardFundedFixture);
            const dayAllocation = await hoard.getNextAllocation();
            expect(dayAllocation).to.eq(applyBPS(balance, allocationBPS));

            const deposit1 = 100_000n * ethers.WeiPerEther;

            const lgndXBuyBurnAmount = applyPercentage(deposit1, LGNDX_BUY_BURN_PERCENT);
            const genesisAmount = applyPercentage(deposit1, GENESIS_PERCENT);
            const buyBurnAmount = deposit1 - lgndXBuyBurnAmount - genesisAmount;

            expect((await auctions.dailyStats(1)).allocation).to.eq(0);
            let snaphot = await makeSnapshot();
            await expect(auctions.connect(user).depositX28(deposit1)).to.changeTokenBalances(
                token,
                [auctions, hoard],
                [dayAllocation, -dayAllocation]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(auctions.connect(user).depositX28(deposit1)).to.changeTokenBalances(
                x28,
                [user, buyburn, lgndxBuyBurn, owner],
                [-deposit1, buyBurnAmount, lgndXBuyBurnAmount, genesisAmount]
            );

            expect((await auctions.dailyStats(1)).allocation).to.eq(dayAllocation);
            expect((await auctions.dailyStats(1)).totalDeposited).to.eq(deposit1);
            const depositInfo = await auctions.depositOf(user, 1);
            expect(await auctions.totalX28Deposited()).to.eq(deposit1);
            expect(depositInfo.amount).to.eq(deposit1);
            expect(depositInfo.cooldown).to.eq(false);
            expect(await auctions.getAuctionPayout(user, 1)).to.eq(dayAllocation);
        });
        it("Correctly process multiplie deposit X28", async function () {
            const { auctions, hoard, user, user2, x28 } = await loadFixture(hoardFundedFixture);
            const dayAllocation = await hoard.getNextAllocation();

            const deposit1 = 100_000n * ethers.WeiPerEther;
            const deposit2 = 300_000n * ethers.WeiPerEther;

            await x28.connect(user).transfer(user2, deposit2);
            await auctions.connect(user).depositX28(deposit1);
            await auctions.connect(user2).depositX28(deposit2);

            expect((await auctions.dailyStats(1)).allocation).to.eq(dayAllocation);
            expect((await auctions.dailyStats(1)).totalDeposited).to.eq(deposit1 + deposit2);
            const depositInfo = await auctions.depositOf(user2, 1);
            expect(depositInfo.amount).to.eq(deposit2);
            expect(depositInfo.cooldown).to.eq(false);
            expect(await auctions.getAuctionPayout(user, 1)).to.eq(dayAllocation / 4n);
            expect(await auctions.getAuctionPayout(user2, 1)).to.eq((dayAllocation * 3n) / 4n);
        });
        it("Correctly process deposit Titanx", async function () {
            const { auctions, hoard, allocationBPS, balance, user, titanX, x28, token, lgndxBuyBurn, buyburn, owner } = await loadFixture(
                hoardFundedFixture
            );
            const dayAllocation = await hoard.getNextAllocation();
            expect(dayAllocation).to.eq(applyBPS(balance, allocationBPS));

            const deposit1 = 100_000n * ethers.WeiPerEther;

            const lgndXBuyBurnAmount = applyPercentage(deposit1, LGNDX_BUY_BURN_PERCENT);
            const genesisAmount = applyPercentage(deposit1, GENESIS_PERCENT);
            const buyBurnAmount = deposit1 - lgndXBuyBurnAmount - genesisAmount;

            expect((await auctions.dailyStats(1)).allocation).to.eq(0);
            let snaphot = await makeSnapshot();
            await expect(auctions.connect(user).depositTitanX(deposit1)).to.changeTokenBalances(
                token,
                [auctions, hoard],
                [dayAllocation, -dayAllocation]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(auctions.connect(user).depositTitanX(deposit1)).to.changeTokenBalances(
                x28,
                [user, buyburn, lgndxBuyBurn, owner],
                [0, buyBurnAmount, lgndXBuyBurnAmount, genesisAmount]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(auctions.connect(user).depositTitanX(deposit1)).to.changeTokenBalances(
                titanX,
                [user, buyburn, lgndxBuyBurn, owner],
                [-deposit1, 0, 0, 0]
            );

            expect((await auctions.dailyStats(1)).allocation).to.eq(dayAllocation);
            expect((await auctions.dailyStats(1)).totalDeposited).to.eq(deposit1);
            const depositInfo = await auctions.depositOf(user, 1);
            expect(await auctions.totalX28Deposited()).to.eq(deposit1);
            expect(depositInfo.amount).to.eq(deposit1);
            expect(depositInfo.cooldown).to.eq(false);
            expect(await auctions.getAuctionPayout(user, 1)).to.eq(dayAllocation);
        });
        it("Correctly process multiplie deposit TitanX", async function () {
            const { auctions, hoard, user, user2, x28, titanX } = await loadFixture(hoardFundedFixture);
            const dayAllocation = await hoard.getNextAllocation();

            const deposit1 = 100_000n * ethers.WeiPerEther;
            const deposit2 = 300_000n * ethers.WeiPerEther;

            await titanX.connect(user).transfer(user2, deposit2);
            await auctions.connect(user).depositTitanX(deposit1);
            await auctions.connect(user2).depositTitanX(deposit2);

            expect((await auctions.dailyStats(1)).allocation).to.eq(dayAllocation);
            expect((await auctions.dailyStats(1)).totalDeposited).to.eq(deposit1 + deposit2);
            const depositInfo = await auctions.depositOf(user2, 1);
            expect(depositInfo.amount).to.eq(deposit2);
            expect(depositInfo.cooldown).to.eq(false);
            expect(await auctions.getAuctionPayout(user, 1)).to.eq(dayAllocation / 4n);
            expect(await auctions.getAuctionPayout(user2, 1)).to.eq((dayAllocation * 3n) / 4n);
        });
        it("Correctly process deposit ETH", async function () {
            const { auctions, hoard, allocationBPS, balance, user, x28, token, lgndxBuyBurn, buyburn, owner } = await loadFixture(hoardFundedFixture);
            const dayAllocation = await hoard.getNextAllocation();
            expect(dayAllocation).to.eq(applyBPS(balance, allocationBPS));

            const deposit1 = 1n * ethers.WeiPerEther;

            const amountOut = await getQuoteExactInputSingle(WETH_ADDRESS, TITANX_ADDRESS, deposit1);
            const minAmountOut = applySlippage(amountOut);

            const lgndXBuyBurnAmount = applyPercentage(amountOut, LGNDX_BUY_BURN_PERCENT);
            const genesisAmount = applyPercentage(amountOut, GENESIS_PERCENT);
            const buyBurnAmount = amountOut - lgndXBuyBurnAmount - genesisAmount;

            expect((await auctions.dailyStats(1)).allocation).to.eq(0);
            let snaphot = await makeSnapshot();
            await expect(auctions.connect(user).depositEth(minAmountOut, await getDeadline(), { value: deposit1 })).to.changeTokenBalances(
                token,
                [auctions, hoard],
                [dayAllocation, -dayAllocation]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(auctions.connect(user).depositEth(minAmountOut, await getDeadline(), { value: deposit1 })).to.changeTokenBalances(
                x28,
                [user, buyburn, lgndxBuyBurn, owner],
                [0, buyBurnAmount, lgndXBuyBurnAmount, genesisAmount]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(auctions.connect(user).depositEth(minAmountOut, await getDeadline(), { value: deposit1 })).to.changeEtherBalances(
                [user, buyburn, lgndxBuyBurn, owner],
                [-deposit1, 0, 0, 0]
            );

            expect((await auctions.dailyStats(1)).allocation).to.eq(dayAllocation);
            expect((await auctions.dailyStats(1)).totalDeposited).to.eq(amountOut);
            const depositInfo = await auctions.depositOf(user, 1);
            expect(await auctions.totalX28Deposited()).to.eq(amountOut);
            expect(depositInfo.amount).to.eq(amountOut);
            expect(depositInfo.cooldown).to.eq(false);
            expect(await auctions.getAuctionPayout(user, 1)).to.eq(dayAllocation);
        });
        it("Correctly mark deposit as restricted, prohibit claiming and claim", async function () {
            const { auctions, user, hoard, token } = await loadFixture(hoardFundedFixture);
            const dayAllocation = await hoard.getNextAllocation();
            const deposit1 = 100_000n * ethers.WeiPerEther;
            let snaphot = await makeSnapshot();
            await time.increaseTo(MINT_END + 86399 - 3601);
            await auctions.connect(user).depositX28(deposit1);
            expect((await auctions.depositOf(user, 1)).cooldown).to.eq(false);
            snaphot = await revertSnaphsot(snaphot);
            await time.increaseTo(MINT_END + 86398);
            await auctions.connect(user).depositX28(deposit1);
            expect((await auctions.depositOf(user, 1)).cooldown).to.eq(true);
            snaphot = await revertSnaphsot(snaphot);
            await time.increaseTo(MINT_END + 86399 - 3600);
            await auctions.connect(user).depositX28(deposit1);
            expect((await auctions.depositOf(user, 1)).cooldown).to.eq(true);
            await time.increaseTo(MINT_END + 86400);
            await expect(auctions.connect(user).claim(1)).to.be.revertedWithCustomError(auctions, "Cooldown");
            await time.increaseTo(MINT_END + 86400 + 3598);
            await expect(auctions.connect(user).claim(1)).to.be.revertedWithCustomError(auctions, "Cooldown");
            await expect(auctions.connect(user).claim(1)).to.changeTokenBalances(token, [auctions, user], [-dayAllocation, dayAllocation]);
        });
        it("Correctly mark additional deposit as restricted and prohibit claiming", async function () {
            const { auctions, user } = await loadFixture(hoardFundedFixture);

            const deposit1 = 100_000n * ethers.WeiPerEther;
            const deposit2 = 200_000n * ethers.WeiPerEther;
            await auctions.connect(user).depositX28(deposit1);
            {
                expect((await auctions.dailyStats(1)).totalDeposited).to.eq(deposit1);
                const depositInfo = await auctions.depositOf(user, 1);
                expect(await auctions.totalX28Deposited()).to.eq(deposit1);
                expect(depositInfo.amount).to.eq(deposit1);
                expect(depositInfo.cooldown).to.eq(false);
            }
            await time.increaseTo(MINT_END + 86399 - 3600);
            await auctions.connect(user).depositX28(deposit2);

            expect((await auctions.dailyStats(1)).totalDeposited).to.eq(deposit1 + deposit2);
            const depositInfo = await auctions.depositOf(user, 1);
            expect(await auctions.totalX28Deposited()).to.eq(deposit1 + deposit2);
            expect(depositInfo.amount).to.eq(deposit1 + deposit2);
            expect(depositInfo.cooldown).to.eq(true);

            await time.increaseTo(MINT_END + 86400);
            await expect(auctions.connect(user).claim(1)).to.be.revertedWithCustomError(auctions, "Cooldown");
        });
    });
    describe("Claims", function () {
        it("Should correctly store data", async function () {
            const { auctions, user, user2, totalDeposited, token, day1Allocation, day2Allocation, deposit4 } = await loadFixture(
                multipleDayAuctionsFixture
            );
            expect(await token.balanceOf(auctions)).to.eq(day1Allocation + day2Allocation);
            expect(await auctions.totalX28Deposited()).to.eq(totalDeposited);
            expect(await auctions.depositOf(user, 2)).to.eql([deposit4, true]);
        });
        it("Should claim previous day", async function () {
            const { auctions, user, day1Allocation, deposit1, deposit2, token } = await loadFixture(multipleDayAuctionsFixture);
            const reward = await auctions.getAuctionPayout(user, 1);
            expect(reward).to.eq((deposit1 * day1Allocation) / (deposit1 + deposit2));
            await expect(auctions.connect(user).claim(1)).to.changeTokenBalances(token, [auctions, user], [-reward, reward]);
            await expect(auctions.connect(user).claim(1)).to.be.revertedWithCustomError(auctions, "NothingToClaim");
        });
        it("Should revert claim of current day", async function () {
            const { auctions, user } = await loadFixture(multipleDayAuctionsFixture);
            await expect(auctions.connect(user).claim(2)).to.be.revertedWithCustomError(auctions, "NotAvailable");
        });
        it("Should batch claim 2 days", async function () {
            const { auctions, user, day1Allocation, deposit1, deposit2, deposit3, deposit4, day2Allocation, token } = await loadFixture(
                multipleDayAuctionsFixture
            );
            const reward = await auctions.batchGetAuctionPayout(user, [1, 2]);
            expect(reward).to.eq((deposit1 * day1Allocation) / (deposit1 + deposit2) + (deposit4 * day2Allocation) / (deposit3 + deposit4));
            await time.increaseTo(MINT_END + 86400 * 2);
            await expect(auctions.connect(user).batchClaim([1, 2])).to.be.revertedWithCustomError(auctions, "Cooldown");
            await time.increaseTo(MINT_END + 86400 * 2 + 5000);
            await expect(auctions.connect(user).batchClaim([1, 2])).to.changeTokenBalances(token, [auctions, user], [-reward, reward]);
            await expect(auctions.connect(user).claim(1)).to.be.revertedWithCustomError(auctions, "NothingToClaim");
            await expect(auctions.connect(user).claim(2)).to.be.revertedWithCustomError(auctions, "NothingToClaim");
            await expect(auctions.connect(user).batchClaim([1, 2])).to.be.revertedWithCustomError(auctions, "NothingToClaim");
        });
        it("Should revert multi claim of current day", async function () {
            const { auctions, user } = await loadFixture(multipleDayAuctionsFixture);
            await expect(auctions.connect(user).batchClaim([1, 2])).to.be.revertedWithCustomError(auctions, "NotAvailable");
        });
        it("Should revert on no participation", async function () {
            const { auctions, deployer } = await loadFixture(multipleDayAuctionsFixture);
            await time.increaseTo(MINT_END + 86400 * 2 + 5000);
            await expect(auctions.connect(deployer).batchClaim([1, 2])).to.be.revertedWithCustomError(auctions, "NothingToClaim");
            await expect(auctions.connect(deployer).claim(1)).to.be.revertedWithCustomError(auctions, "NothingToClaim");
        });
        it("Should claim everything", async function () {
            const { auctions, user, user2, token } = await loadFixture(multipleDayAuctionsFixture);
            await time.increaseTo(MINT_END + 86400 * 2 + 5000);
            await auctions.connect(user).batchClaim([1, 2]);
            await auctions.connect(user2).batchClaim([1, 2]);
            expect(await token.balanceOf(auctions)).to.approximately(0, 2);
        });
    });
});
