import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";

import { protocolStartFixture, deployFixture, mintStartFixture } from "../config/fixtures";
import { applyBPS, getDeadline, passDays } from "../config/utils";
import { PROTOCOL_START } from "../config/constants";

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
            const { buyburn, user2, balance, x28 } = await loadFixture(protocolStartFixture);
            console.log("///////////// B1 //////////////");
            const deadline = await getDeadline();
            const dailyAllocation = applyBPS(balance, 800);
            const singleInterval = dailyAllocation / 288n;
            const incentive = applyBPS(singleInterval, 30);
            await expect(buyburn.connect(user2).buyAndBurn(0, deadline)).to.changeTokenBalances(x28, [buyburn, user2], [-singleInterval, incentive]);
            console.log("///////////// B2 //////////////");
            await time.increase(350);
            const deadline2 = await getDeadline();
            await expect(buyburn.connect(user2).buyAndBurn(0, deadline2)).to.changeTokenBalances(x28, [buyburn, user2], [-singleInterval, incentive]);
        });
        it("Should buyBurn on day 2 - 2 intervals", async function () {
            const { buyburn, user2, balance, x28 } = await loadFixture(protocolStartFixture);
            const dailyAllocation = applyBPS(balance, 800);
            const singleInterval = dailyAllocation / 288n;
            const incentive = applyBPS(singleInterval * 2n, 30);
            await time.increase(350);
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2],
                [-singleInterval * 2n, incentive]
            );
        });
        it("Should buyBurn on last interval of day 2 - 288 intervals", async function () {
            const { buyburn, user2, balance, x28 } = await loadFixture(protocolStartFixture);
            await passDays(1, -10);
            const dailyAllocation = applyBPS(balance, 800);
            const singleInterval = dailyAllocation / 288n;
            const incentive = applyBPS(singleInterval * 288n, 30);
            console.log("///////////// B2-288 //////////////");
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2],
                [-singleInterval * 288n, incentive]
            );
            await time.increase(200);
            console.log("///////////// B3-1 //////////////");
            const newBalance = balance - singleInterval * 288n;
            const newSingleInterval = applyBPS(newBalance, 800) / 288n;
            const newIncentive = applyBPS(newSingleInterval, 30);
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2],
                [-newSingleInterval, newIncentive]
            );
        });
        it("Should buyBurn exactly on day 3 - 288 intervals", async function () {
            const { buyburn, user2, balance, x28 } = await loadFixture(protocolStartFixture);

            const dailyAllocation = applyBPS(balance, 800);
            const singleInterval = dailyAllocation / 288n;
            const incentive = applyBPS(singleInterval * 288n, 30);
            console.log("///////////// B2-288 //////////////");
            await time.increaseTo(PROTOCOL_START + 86398);
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2],
                [-singleInterval * 288n, incentive]
            );
        });
        it("Should buyBurn partial day 2 + day 3-1 - 287 intervals", async function () {
            const { titanX, user, x28, buyburn, user2, balance } = await loadFixture(protocolStartFixture);
            console.log("///////////// B2-1 //////////////");

            const dailyAllocation = applyBPS(balance, 800);
            const singleInterval = dailyAllocation / 288n;
            const incentive = applyBPS(singleInterval, 30);
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2],
                [-singleInterval, incentive]
            );
            const additionalBalance = 10_000_000_000n * ethers.WeiPerEther;
            const newBalance = balance + additionalBalance;
            await titanX.connect(user).approve(x28, ethers.MaxUint256);
            await x28.connect(user).mintX28withTitanX(additionalBalance);
            await x28.connect(user).transfer(buyburn, additionalBalance);
            await time.increase(500);
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2],
                [-singleInterval, incentive]
            );
            console.log("///////////// B3-287 //////////////");

            const newDailyAllocation = applyBPS(newBalance - singleInterval * 288n, 800);
            const newSingleInterval = newDailyAllocation / 288n;
            console.log("COMPUTED newSingleInterval: ", newSingleInterval);
            const totalForInterval = singleInterval * 286n + newSingleInterval;
            const newIncentive = applyBPS(totalForInterval, 30);

            await time.increaseTo(PROTOCOL_START + 86399);
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2],
                [-totalForInterval, newIncentive]
            );
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.be.revertedWithCustomError(buyburn, "NoAllocation");
            await time.increase(300);
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2],
                [-newSingleInterval, applyBPS(newSingleInterval, 30)]
            );
        });
    });
});
