import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";

import { protocolBuyBurnStartFixture, deployFixture, mintStartFixture, feeCollectionBuyBurnFixture, lpDeployedFixture } from "../config/fixtures";
import { applyBPS, applySlippage, getDeadline, getQuoteExactInputSingle, makeSnapshot, passDays, revertSnaphsot } from "../config/utils";
import {
    DAY_TWO_START,
    HOARD_ALOCATION,
    INTERVALS_PER_DAY,
    LP_INJECTION_ALOCATION,
    POOL_FEE_1PERCENT,
    REWARD_ALOCATION,
    STARTING_ALOCATION,
    X28_ADDRESS,
} from "../config/constants";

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
        describe("Buy & Burn", function () {
            it("Should buyBurn on day 2 - two consecutive intervals", async function () {
                const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard, rewards } = await loadFixture(
                    protocolBuyBurnStartFixture
                );
                expect(await x28.balanceOf(buyburn)).to.eq(balance);
                const dailyAllocation = applyBPS(balance, STARTING_ALOCATION);
                const singleInterval = dailyAllocation / INTERVALS_PER_DAY;
                const incentive = applyBPS(singleInterval, incentiveFeeBPS);
                const injectionAllocation = applyBPS(singleInterval, LP_INJECTION_ALOCATION);
                const swapAmount = singleInterval - incentive - injectionAllocation;
                const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                const minAmountOut = applySlippage(amountOut);
                const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
                const rewardAllocation = applyBPS(amountOut, REWARD_ALOCATION);
                const burnAllocation = amountOut - hoardAllocation - rewardAllocation;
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
                    [buyburn, hoard, rewards],
                    [0, hoardAllocation, rewardAllocation]
                );
                expect(await token.totalBurned()).to.eq(burnAllocation);
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                    buyburn,
                    "NoAllocation"
                );

                await time.increase(350);
                const amountOut2 = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                const hoardAllocation2 = applyBPS(amountOut2, HOARD_ALOCATION);
                const rewardAllocation2 = applyBPS(amountOut2, REWARD_ALOCATION);
                const burnAllocation2 = amountOut2 - hoardAllocation2 - rewardAllocation2;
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
                    [buyburn, hoard, rewards],
                    [0, hoardAllocation2, rewardAllocation2]
                );
                expect(await token.totalBurned()).to.eq(burnAllocation + burnAllocation2);
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                    buyburn,
                    "NoAllocation"
                );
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
                const rewardAllocation = applyBPS(amountOut, REWARD_ALOCATION);
                const burnAllocation = amountOut - hoardAllocation - rewardAllocation;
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
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                    buyburn,
                    "NoAllocation"
                );
            });
            it("Should buyBurn on last interval of day 2 - 288 intervals + 1 interval on day 3", async function () {
                const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard, rewards } = await loadFixture(
                    protocolBuyBurnStartFixture
                );
                const dailyAllocation = applyBPS(balance, STARTING_ALOCATION);
                const singleInterval = dailyAllocation / INTERVALS_PER_DAY;
                const allocation = singleInterval * INTERVALS_PER_DAY;
                const incentive = applyBPS(allocation, incentiveFeeBPS);
                const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
                const swapAmount = allocation - incentive - injectionAllocation;
                const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                const minAmountOut = applySlippage(amountOut);
                const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
                const rewardAllocation = applyBPS(amountOut, REWARD_ALOCATION);
                const burnAllocation = amountOut - hoardAllocation - rewardAllocation;
                await time.increaseTo(DAY_TWO_START + 86350);
                let snaphot = await makeSnapshot();
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                    x28,
                    [buyburn, user2, lpInjector],
                    [-allocation, incentive, injectionAllocation]
                );
                snaphot = await revertSnaphsot(snaphot);
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                    token,
                    [buyburn, hoard, rewards],
                    [0, hoardAllocation, rewardAllocation]
                );
                expect(await token.totalBurned()).to.eq(burnAllocation);
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                    buyburn,
                    "NoAllocation"
                );
                console.log("///////////// B3-1 //////////////");
                await time.increaseTo(DAY_TWO_START + 86400);
                const newBalance = balance - singleInterval * INTERVALS_PER_DAY;
                const newAlloctation = applyBPS(newBalance, STARTING_ALOCATION) / INTERVALS_PER_DAY;
                {
                    const previousBurned = await token.totalBurned();
                    const incentive = applyBPS(newAlloctation, incentiveFeeBPS);
                    const injectionAllocation = applyBPS(newAlloctation, LP_INJECTION_ALOCATION);
                    const swapAmount = newAlloctation - incentive - injectionAllocation;
                    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                    const minAmountOut = applySlippage(amountOut);
                    const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
                    const rewardAllocation = applyBPS(amountOut, REWARD_ALOCATION);
                    const burnAllocation = amountOut - hoardAllocation - rewardAllocation;
                    snaphot = await makeSnapshot();
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        x28,
                        [buyburn, user2, lpInjector],
                        [-newAlloctation, incentive, injectionAllocation]
                    );
                    snaphot = await revertSnaphsot(snaphot);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        token,
                        [buyburn, hoard, rewards],
                        [0, hoardAllocation, rewardAllocation]
                    );
                    expect(await token.totalBurned()).to.eq(burnAllocation + previousBurned);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                        buyburn,
                        "NoAllocation"
                    );
                }
            });
            it("Should buyBurn exactly on day 3 - 289 intervals", async function () {
                const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard, rewards } = await loadFixture(
                    protocolBuyBurnStartFixture
                );

                console.log("///////////// B3-289 //////////////");
                const day2Allocation = applyBPS(balance, STARTING_ALOCATION);
                const interval2 = day2Allocation / INTERVALS_PER_DAY;
                const day3Balance = balance - day2Allocation;
                const day3Allocation = applyBPS(day3Balance, STARTING_ALOCATION);
                const interval3 = day3Allocation / INTERVALS_PER_DAY;
                const allocation = interval2 * INTERVALS_PER_DAY + interval3;

                const incentive = applyBPS(allocation, incentiveFeeBPS);
                const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
                const swapAmount = allocation - incentive - injectionAllocation;
                const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                const minAmountOut = applySlippage(amountOut);
                const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
                const rewardAllocation = applyBPS(amountOut, REWARD_ALOCATION);
                const burnAllocation = amountOut - hoardAllocation - rewardAllocation;
                await time.increaseTo(DAY_TWO_START + 86399);
                let snaphot = await makeSnapshot();
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                    x28,
                    [buyburn, user2, lpInjector],
                    [-allocation, incentive, injectionAllocation]
                );
                snaphot = await revertSnaphsot(snaphot);
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                    token,
                    [buyburn, hoard, rewards],
                    [0, hoardAllocation, rewardAllocation]
                );
                expect(await token.totalBurned()).to.eq(burnAllocation);
                await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                    buyburn,
                    "NoAllocation"
                );
            });
            it("Should buyBurn day 3 - 287 + day 4 - 6 intervals", async function () {
                const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard, rewards } = await loadFixture(
                    protocolBuyBurnStartFixture
                );

                console.log("///////////// B3-289 //////////////");
                {
                    const day2Allocation = applyBPS(balance, STARTING_ALOCATION);
                    const interval2 = day2Allocation / INTERVALS_PER_DAY;
                    const day3Balance = balance - day2Allocation;
                    const day3Allocation = applyBPS(day3Balance, STARTING_ALOCATION);
                    const interval3 = day3Allocation / INTERVALS_PER_DAY;
                    const allocation = interval2 * INTERVALS_PER_DAY + interval3;
                    const incentive = applyBPS(allocation, incentiveFeeBPS);
                    const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
                    const swapAmount = allocation - incentive - injectionAllocation;
                    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                    const minAmountOut = applySlippage(amountOut);
                    await time.increaseTo(DAY_TWO_START + 86400);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        x28,
                        [buyburn, user2, lpInjector],
                        [-allocation, incentive, injectionAllocation]
                    );
                }
                console.log("///////////// B4-289 //////////////");
                {
                    const day3Balance = await buyburn.lastX28Balance();
                    const day3Allocation = applyBPS(day3Balance, STARTING_ALOCATION);
                    const interval3 = day3Allocation / INTERVALS_PER_DAY;

                    const day4Balance = day3Balance - interval3 * 288n;
                    const day4Allocation = applyBPS(day4Balance, STARTING_ALOCATION);
                    const interval4 = day4Allocation / INTERVALS_PER_DAY;

                    const allocation = interval3 * 287n + interval4 * 6n;

                    const incentive = applyBPS(allocation, incentiveFeeBPS);
                    const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
                    const swapAmount = allocation - incentive - injectionAllocation;
                    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                    const minAmountOut = applySlippage(amountOut);
                    const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
                    const rewardAllocation = applyBPS(amountOut, REWARD_ALOCATION);
                    const burnAllocation = amountOut - hoardAllocation - rewardAllocation;
                    const previousBurned = await token.totalBurned();
                    await time.increaseTo(DAY_TWO_START + 86400 * 2 + 300 * 5);
                    let snaphot = await makeSnapshot();
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        x28,
                        [buyburn, user2, lpInjector],
                        [-allocation, incentive, injectionAllocation]
                    );
                    snaphot = await revertSnaphsot(snaphot);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        token,
                        [buyburn, hoard, rewards],
                        [0, hoardAllocation, rewardAllocation]
                    );
                    expect(await token.totalBurned()).to.eq(burnAllocation + previousBurned);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                        buyburn,
                        "NoAllocation"
                    );
                }
            });
            it("Should buyBurn day 3 - 287 + full day 4 + day 5 - 6 intervals", async function () {
                const { token, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard, rewards } = await loadFixture(
                    protocolBuyBurnStartFixture
                );

                console.log("///////////// B3-289 //////////////");
                {
                    const day2Allocation = applyBPS(balance, STARTING_ALOCATION);
                    const interval2 = day2Allocation / INTERVALS_PER_DAY;
                    const day3Balance = balance - day2Allocation;
                    const day3Allocation = applyBPS(day3Balance, STARTING_ALOCATION);
                    const interval3 = day3Allocation / INTERVALS_PER_DAY;
                    const allocation = interval2 * INTERVALS_PER_DAY + interval3;
                    const incentive = applyBPS(allocation, incentiveFeeBPS);
                    const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
                    const swapAmount = allocation - incentive - injectionAllocation;
                    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                    const minAmountOut = applySlippage(amountOut);
                    await time.increaseTo(DAY_TWO_START + 86400);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        x28,
                        [buyburn, user2, lpInjector],
                        [-allocation, incentive, injectionAllocation]
                    );
                }
                console.log("///////////// B5-1 //////////////");
                {
                    const day3Balance = await buyburn.lastX28Balance();
                    const day3Allocation = applyBPS(day3Balance, STARTING_ALOCATION);
                    const interval3 = day3Allocation / INTERVALS_PER_DAY;

                    const day4Balance = day3Balance - interval3 * 288n;
                    const day4Allocation = applyBPS(day4Balance, STARTING_ALOCATION);
                    const interval4 = day4Allocation / INTERVALS_PER_DAY;

                    const day5Balance = day4Balance - interval4 * 288n;
                    const day5Allocation = applyBPS(day5Balance, STARTING_ALOCATION);
                    const interval5 = day5Allocation / INTERVALS_PER_DAY;

                    const allocation = interval3 * 287n + interval4 * 288n + interval5 * 6n;

                    const incentive = applyBPS(allocation, incentiveFeeBPS);
                    const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
                    const swapAmount = allocation - incentive - injectionAllocation;
                    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                    const minAmountOut = applySlippage(amountOut);
                    const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
                    const rewardAllocation = applyBPS(amountOut, REWARD_ALOCATION);
                    const burnAllocation = amountOut - hoardAllocation - rewardAllocation;
                    const previousBurned = await token.totalBurned();
                    await time.increaseTo(DAY_TWO_START + 86400 * 3 + 300 * 5);
                    let snaphot = await makeSnapshot();
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        x28,
                        [buyburn, user2, lpInjector],
                        [-allocation, incentive, injectionAllocation]
                    );
                    snaphot = await revertSnaphsot(snaphot);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        token,
                        [buyburn, hoard, rewards],
                        [0, hoardAllocation, rewardAllocation]
                    );
                    expect(await token.totalBurned()).to.eq(burnAllocation + previousBurned);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                        buyburn,
                        "NoAllocation"
                    );
                }
            });
            it("Should handle increase in balance buyBurn day 3 - 287 + full day 4 + day 5 - 6 intervals", async function () {
                const { token, titanX, user, buyburn, user2, balance, x28, incentiveFeeBPS, lpInjector, hoard, rewards } = await loadFixture(
                    protocolBuyBurnStartFixture
                );

                console.log("///////////// B3-289 //////////////");
                {
                    const day2Allocation = applyBPS(balance, STARTING_ALOCATION);
                    const interval2 = day2Allocation / INTERVALS_PER_DAY;
                    const day3Balance = balance - day2Allocation;
                    const day3Allocation = applyBPS(day3Balance, STARTING_ALOCATION);
                    const interval3 = day3Allocation / INTERVALS_PER_DAY;
                    const allocation = interval2 * INTERVALS_PER_DAY + interval3;
                    const incentive = applyBPS(allocation, incentiveFeeBPS);
                    const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
                    const swapAmount = allocation - incentive - injectionAllocation;
                    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                    const minAmountOut = applySlippage(amountOut);
                    await time.increaseTo(DAY_TWO_START + 86400);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        x28,
                        [buyburn, user2, lpInjector],
                        [-allocation, incentive, injectionAllocation]
                    );
                }
                await titanX.connect(user).approve(x28, ethers.MaxUint256);
                await x28.connect(user).mintX28withTitanX(balance);
                await x28.connect(user).transfer(buyburn, balance);
                console.log("///////////// B5-1 //////////////");
                {
                    const day3Balance = await buyburn.lastX28Balance();
                    const day3Allocation = applyBPS(day3Balance, STARTING_ALOCATION);
                    const interval3 = day3Allocation / INTERVALS_PER_DAY;

                    const day4Balance = day3Balance - interval3 * 288n + balance;
                    const day4Allocation = applyBPS(day4Balance, STARTING_ALOCATION);
                    const interval4 = day4Allocation / INTERVALS_PER_DAY;

                    const day5Balance = day4Balance - interval4 * 288n;
                    const day5Allocation = applyBPS(day5Balance, STARTING_ALOCATION);
                    const interval5 = day5Allocation / INTERVALS_PER_DAY;

                    const allocation = interval3 * 287n + interval4 * 288n + interval5 * 6n;

                    const incentive = applyBPS(allocation, incentiveFeeBPS);
                    const injectionAllocation = applyBPS(allocation, LP_INJECTION_ALOCATION);
                    const swapAmount = allocation - incentive - injectionAllocation;
                    const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
                    const minAmountOut = applySlippage(amountOut);
                    const hoardAllocation = applyBPS(amountOut, HOARD_ALOCATION);
                    const rewardAllocation = applyBPS(amountOut, REWARD_ALOCATION);
                    const burnAllocation = amountOut - hoardAllocation - rewardAllocation;
                    const previousBurned = await token.totalBurned();
                    await time.increaseTo(DAY_TWO_START + 86400 * 3 + 300 * 5);
                    let snaphot = await makeSnapshot();
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        x28,
                        [buyburn, user2, lpInjector],
                        [-allocation, incentive, injectionAllocation]
                    );
                    snaphot = await revertSnaphsot(snaphot);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.changeTokenBalances(
                        token,
                        [buyburn, hoard, rewards],
                        [0, hoardAllocation, rewardAllocation]
                    );
                    expect(await token.totalBurned()).to.eq(burnAllocation + previousBurned);
                    await expect(buyburn.connect(user2).buyAndBurn(minAmountOut, await getDeadline())).to.be.revertedWithCustomError(
                        buyburn,
                        "NoAllocation"
                    );
                }
            });
        });
        describe("Fee Collection", function () {
            it("Should collect fees from the pool", async function () {
                const { x28, buyburn, hoard, user, routerV3, token } = await loadFixture(lpDeployedFixture);
                const x28SwapAmount = 100_000_000n * ethers.WeiPerEther;
                const mziSwapAmount = 10_000_000n * ethers.WeiPerEther;
                const x28fee = applyBPS(x28SwapAmount, 100);
                const mzifee = applyBPS(mziSwapAmount, 100);
                await x28.connect(user).approve(routerV3, x28SwapAmount);
                await token.connect(user).approve(routerV3, x28SwapAmount);
                await routerV3.connect(user).exactInputSingle({
                    tokenIn: x28,
                    tokenOut: token,
                    amountIn: x28SwapAmount,
                    recipient: user,
                    amountOutMinimum: 0,
                    sqrtPriceLimitX96: 0n,
                    fee: POOL_FEE_1PERCENT,
                    deadline: await getDeadline(),
                });
                await routerV3.connect(user).exactInputSingle({
                    tokenIn: token,
                    tokenOut: x28,
                    amountIn: mziSwapAmount,
                    recipient: user,
                    amountOutMinimum: 0,
                    sqrtPriceLimitX96: 0n,
                    fee: POOL_FEE_1PERCENT,
                    deadline: await getDeadline(),
                });
                let snaphot = await makeSnapshot();
                await expect(buyburn.collectFees()).to.changeTokenBalance(x28, buyburn, x28fee - 1n);
                snaphot = await revertSnaphsot(snaphot);
                await expect(buyburn.collectFees()).to.changeTokenBalance(token, hoard, mzifee - 1n);
                snaphot = await revertSnaphsot(snaphot);
                await expect(buyburn.collectFees())
                    .to.emit(buyburn, "FeesCollected")
                    .withArgs(x28fee - 1n, mzifee - 1n);
            });
        });
    });
});
