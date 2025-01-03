import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";
import { deployFixture, lpInjectorFixture, lpInjectorFundedFixture } from "../config/fixtures";
import {
    applyBPS,
    applySlippage,
    calculateOptimalLiquidityFromPool,
    getDeadline,
    getQuoteExactInputSingle,
    makeSnapshot,
    passDays,
    revertSnaphsot,
} from "../config/utils";

describe("MIZUCHI LP INJECTOR", function () {
    describe("Deployment && Errors", function () {
        it("Should set correct owner", async function () {
            const { lpInjector, owner } = await loadFixture(lpInjectorFixture);
            expect(await lpInjector.owner()).to.eq(owner);
        });
        it("Should revert on no address set", async function () {
            const { lpInjector } = await loadFixture(deployFixture);
            await expect(lpInjector.inject(0, 0, 0, 0, await getDeadline())).to.be.revertedWithCustomError(lpInjector, "InjectorInactive");
        });
        it("Should revert on no allocation", async function () {
            const { lpInjector } = await loadFixture(lpInjectorFixture);
            await expect(lpInjector.inject(0, 0, 0, 0, await getDeadline())).to.be.revertedWithCustomError(lpInjector, "InsufficientBalance");
        });
    });
    describe("Injection", function () {
        it("Should perform injection", async function () {
            const { lpInjector, user2, interval, capPerCall, incentiveFeeBPS, x28, titanX, token, titanXMizuchiLp } = await loadFixture(
                lpInjectorFundedFixture
            );
            const [x28Amount, titanXBalance, mziBalance, nextInjection] = await lpInjector.getInjectionParams();
            expect(x28Amount).to.eq(capPerCall);
            expect(titanXBalance).to.eq(0);
            expect(mziBalance).to.eq(0);
            expect(nextInjection).to.eq(interval);

            const incentive = applyBPS(x28Amount, incentiveFeeBPS);
            const allocationAfterIncentive = x28Amount - incentive;
            const mziSwapAmountIn = allocationAfterIncentive / 2n;
            const titanXSwapAmountIn = allocationAfterIncentive - mziSwapAmountIn;

            const amountOutMzi = await getQuoteExactInputSingle(x28.target.toString(), token.target.toString(), mziSwapAmountIn);
            const amountOutTitanX = await getQuoteExactInputSingle(x28.target.toString(), titanX.target.toString(), titanXSwapAmountIn);

            const minAmountMzi = applySlippage(amountOutMzi);
            const minAmountTitanX = applySlippage(amountOutTitanX);

            const { amountDesiredMzi, amountDesiredTitanX } = await calculateOptimalLiquidityFromPool(
                mziBalance + amountOutMzi,
                token.target.toString(),
                titanXBalance + amountOutTitanX,
                titanX.target.toString(),
                titanXMizuchiLp
            );

            const minAmountDesiredMzi = applySlippage(amountDesiredMzi);
            const minAmountDesiredTitanX = applySlippage(amountDesiredTitanX);

            let snaphot = await makeSnapshot();
            await expect(
                lpInjector.connect(user2).inject(minAmountMzi, minAmountTitanX, minAmountDesiredMzi, minAmountDesiredTitanX, await getDeadline())
            ).to.changeTokenBalances(x28, [lpInjector, user2], [-x28Amount, incentive]);
            snaphot = await revertSnaphsot(snaphot);
            await expect(
                lpInjector.connect(user2).inject(minAmountMzi, minAmountTitanX, minAmountDesiredMzi, minAmountDesiredTitanX, await getDeadline())
            ).to.changeTokenBalances(token, [lpInjector, titanXMizuchiLp], [amountOutMzi - amountDesiredMzi, amountDesiredMzi]);
            snaphot = await revertSnaphsot(snaphot);
            await expect(
                lpInjector.connect(user2).inject(minAmountMzi, minAmountTitanX, minAmountDesiredMzi, minAmountDesiredTitanX, await getDeadline())
            ).to.changeTokenBalances(titanX, [lpInjector, titanXMizuchiLp], [0, amountDesiredTitanX]);

            await expect(
                lpInjector.connect(user2).inject(minAmountMzi, minAmountTitanX, minAmountDesiredMzi, minAmountDesiredTitanX, await getDeadline())
            ).to.be.revertedWithCustomError(lpInjector, "Cooldown");

            const updatedInfo = await lpInjector.getInjectionParams();
            console.log("TitanX: ", ethers.formatEther(updatedInfo.titanXBalance));
            console.log("MZI: ", ethers.formatEther(updatedInfo.mziBalance));

            await expect(lpInjector.connect(user2).burn()).to.be.revertedWithCustomError(lpInjector, "Cooldown");
            await passDays(30);
            await expect(lpInjector.connect(user2).burn()).to.changeTokenBalance(token, lpInjector, -updatedInfo.mziBalance);
        });
    });
});
