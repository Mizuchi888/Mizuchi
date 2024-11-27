import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";

import { protocolStartFixture, deployFixture, mintStartFixture } from "../config/fixtures";
import { getDeadline, passDays } from "../config/utils";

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
        it("Should buyBurn on day 3 - 288 intervals", async function () {
            const { buyburn, user2 } = await loadFixture(protocolStartFixture);
            await passDays(1, -10);
            const deadline2 = await getDeadline();
            console.log("///////////// B3-288 //////////////");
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
            await passDays(1, -10);
            const deadline2 = await getDeadline();
            console.log("///////////// B2-288 //////////////");
            await buyburn.connect(user2).buyAndBurn(0, deadline2);
            console.log("///////////// B3-1 //////////////");
            await time.increase(500);
            const deadline3 = await getDeadline();
            await buyburn.connect(user2).buyAndBurn(0, deadline3);
        });
    });
});
