import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";

import { protocolBuyBurnStartFixture, deployFixture, mintStartFixture } from "../config/fixtures";
import { applyBPS, applySlippage, getDeadline, getQuoteExactInputSingle, makeSnapshot, passDays, revertSnaphsot } from "../config/utils";
import { DAY_TWO_START, HOARD_ALOCATION, INTERVALS_PER_DAY, LP_INJECTION_ALOCATION, STARTING_ALOCATION, X28_ADDRESS } from "../config/constants";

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
        it("Should buyBurn on day 2 - two consecutive intervals", async function () {
            const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard } = await loadFixture(protocolBuyBurnStartFixture);
            expect(await x28.balanceOf(buyburn)).to.eq(balance);
            const dailyAllocation = applyBPS(balance, STARTING_ALOCATION);
            const singleInterval = dailyAllocation / INTERVALS_PER_DAY;
            const incentive = applyBPS(singleInterval, incentiveFeeBPS);
            const injectionAllocation = applyBPS(singleInterval, LP_INJECTION_ALOCATION);
            const swapAmount = singleInterval - incentive - injectionAllocation;
            const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
            const minAmountOut = applySlippage(amountOut);
            const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
            const burnAllocation = amountOut - hoardAllocation;
            let snaphot = await makeSnapshot();
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.be.revertedWithCustomError(buyburn, "TWAP");
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2, lpInjector],
                [-singleInterval, incentive, injectionAllocation]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                token,
                [buyburn, hoard],
                [0, hoardAllocation]
            );
            expect(await token.totalBurned()).to.eq(burnAllocation);
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(buyburn, "NoAllocation");

            console.log("///////////// B2 //////////////");
            await time.increase(350);
            const amountOut2 = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
            const hoardAllocation2 = applyBPS(amountOut2, HOARD_ALOCATION);
            const burnAllocation2 = amountOut2 - hoardAllocation2;
            snaphot = await makeSnapshot();
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.be.revertedWithCustomError(buyburn, "TWAP");
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2, lpInjector],
                [-singleInterval, incentive, injectionAllocation]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                token,
                [buyburn, hoard],
                [0, hoardAllocation2]
            );
            expect(await token.totalBurned()).to.eq(burnAllocation + burnAllocation2);
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(buyburn, "NoAllocation");
        });
        it("Should buyBurn on day 2 - 2 intervals", async function () {
            const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard } = await loadFixture(protocolBuyBurnStartFixture);
            const dailyAllocation = applyBPS(balance, STARTING_ALOCATION);
            const singleInterval = dailyAllocation / INTERVALS_PER_DAY;
            const allocation = singleInterval * 2n;
            const incentive = applyBPS(allocation, incentiveFeeBPS);
            const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
            const swapAmount = allocation - incentive - injectionAllocation;
            const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
            const minAmountOut = applySlippage(amountOut);
            const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
            const burnAllocation = amountOut - hoardAllocation;
            await time.increase(350);
            let snaphot = await makeSnapshot();
            await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.be.revertedWithCustomError(buyburn, "TWAP");
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                x28,
                [buyburn, user2, lpInjector],
                [-allocation, incentive, injectionAllocation]
            );
            snaphot = await revertSnaphsot(snaphot);
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                token,
                [buyburn, hoard],
                [0, hoardAllocation]
            );
            expect(await token.totalBurned()).to.eq(burnAllocation);
            await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(buyburn, "NoAllocation");
        });
        it("Should correctly calculate intervals on start of of day 3", async function () {
            const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard } = await loadFixture(protocolBuyBurnStartFixture);
            const time = DAY_TWO_START;
            console.log(time);
            const [currentAllocation, currentIntervalEnd, previousUtilization] = await buyburn.calculateCurrentInterval(time, balance);
            console.log(currentAllocation, currentIntervalEnd);
        });

        // it("Should buyBurn on last interval of day 2 - 288 intervals", async function () {
        //     const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard } = await loadFixture(protocolBuyBurnStartFixture);
        //     await passDays(1, -1);
        //     const dailyAllocation = applyBPS(balance, STARTING_ALOCATION);
        //     const singleInterval = dailyAllocation / INTERVALS_PER_DAY;
        //     const allocation = singleInterval * INTERVALS_PER_DAY;
        //     const incentive = applyBPS(allocation, incentiveFeeBPS);
        //     const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
        //     const swapAmount = allocation - incentive - injectionAllocation;
        //     const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
        //     const minAmountOut = applySlippage(amountOut);
        //     const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
        //     const burnAllocation = amountOut - hoardAllocation;
        //     // await time.increase(350);
        //     let snaphot = await makeSnapshot();
        //     await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.be.revertedWithCustomError(buyburn, "TWAP");
        //     await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
        //         x28,
        //         [buyburn, user2, lpInjector],
        //         [-allocation, incentive, injectionAllocation]
        //     );
        //     snaphot = await revertSnaphsot(snaphot);
        //     await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
        //         token,
        //         [buyburn, hoard],
        //         [0, hoardAllocation]
        //     );
        //     expect(await token.totalBurned()).to.eq(burnAllocation);
        //     await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(buyburn, "NoAllocation");
        //     // console.log("///////////// B3-1 //////////////");
        //     // await time.increase(200);
        //     // const newBalance = balance - singleInterval * 288n;
        //     // const newSingleInterval = applyBPS(newBalance, 800) / 288n;
        //     // const newIncentive = applyBPS(newSingleInterval, 30);
        //     // await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
        //     //     x28,
        //     //     [buyburn, user2],
        //     //     [-newSingleInterval, newIncentive]
        //     // );
        // });
        // it("Should buyBurn exactly on day 3 - 288 intervals", async function () {
        //     const { buyburn, user2, balance, x28 } = await loadFixture(protocolStartFixture);

        //     const dailyAllocation = applyBPS(balance, 800);
        //     const singleInterval = dailyAllocation / 288n;
        //     const incentive = applyBPS(singleInterval * 288n, 30);
        //     console.log("///////////// B2-288 //////////////");
        //     await time.increaseTo(DAY_TWO_START + 86398);
        //     await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
        //         x28,
        //         [buyburn, user2],
        //         [-singleInterval * 288n, incentive]
        //     );
        // });
        // it("Should buyBurn partial day 2 + day 3-1 - 287 intervals", async function () {
        //     const { titanX, user, x28, buyburn, user2, balance } = await loadFixture(protocolStartFixture);
        //     console.log("///////////// B2-1 //////////////");

        //     const dailyAllocation = applyBPS(balance, 800);
        //     const singleInterval = dailyAllocation / 288n;
        //     const incentive = applyBPS(singleInterval, 30);
        //     await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
        //         x28,
        //         [buyburn, user2],
        //         [-singleInterval, incentive]
        //     );
        //     const additionalBalance = 10_000_000_000n * ethers.WeiPerEther;
        //     const newBalance = balance + additionalBalance;
        //     await titanX.connect(user).approve(x28, ethers.MaxUint256);
        //     await x28.connect(user).mintX28withTitanX(additionalBalance);
        //     await x28.connect(user).transfer(buyburn, additionalBalance);
        //     await time.increase(500);
        //     await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
        //         x28,
        //         [buyburn, user2],
        //         [-singleInterval, incentive]
        //     );
        //     console.log("///////////// B3-287 //////////////");

        //     const newDailyAllocation = applyBPS(newBalance - singleInterval * 288n, 800);
        //     const newSingleInterval = newDailyAllocation / 288n;
        //     console.log("COMPUTED newSingleInterval: ", newSingleInterval);
        //     const totalForInterval = singleInterval * 286n + newSingleInterval;
        //     const newIncentive = applyBPS(totalForInterval, 30);

        //     await time.increaseTo(DAY_TWO_START + 86399);
        //     await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
        //         x28,
        //         [buyburn, user2],
        //         [-totalForInterval, newIncentive]
        //     );
        //     await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.be.revertedWithCustomError(buyburn, "NoAllocation");
        //     await time.increase(300);
        //     await expect(buyburn.connect(user2).buyAndBurn(0, await getDeadline())).to.changeTokenBalances(
        //         x28,
        //         [buyburn, user2],
        //         [-newSingleInterval, applyBPS(newSingleInterval, 30)]
        //     );
        // });
    });
});
