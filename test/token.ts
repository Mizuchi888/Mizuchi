import { time, loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { expect } from "chai";
import { ethers } from "hardhat";

import {
    deployFixture,
    halfNftsMinted,
    lpDeployedFixture,
    lpRequirementMintedTitanX,
    lpRequirementMintedX28,
    mintStartFixture,
    nftsMinted,
} from "../config/fixtures";
import { applyPercentage, getDeadline, getQuoteExactInputSingle, getTotalPrice } from "../config/utils";
import {
    AUCTIONS_SEED_PERCENT,
    GENESIS_PERCENT,
    LGNDX_BUY_BURN_PERCENT,
    LP_POOL_SIZE,
    MAIN_LP_PERCENT,
    MINT_END,
    POOL_FEE_1PERCENT,
    SECONDARY_LP_PERCENT,
    X28_ADDRESS,
} from "../config/constants";
import { ISwapRouter, IX28, Mizuchi } from "../typechain-types";

describe("MIZUCHI TOKEN", function () {
    describe("Deployment && Errors", function () {
        it("Should set correct addresses", async function () {
            const { owner, hoard, buyburn, token, nft, rewards, auctions } = await loadFixture(deployFixture);
            await token.connect(owner).setProtocolAddresses(nft, buyburn, hoard, rewards, auctions);
            expect(await token.owner()).to.eq(owner);
            expect(await token.MIZUCHI_NFT()).to.eq(nft);
            expect(await token.MIZUCHI_HOARD()).to.eq(hoard);
            expect(await token.MIZUCHI_BUY_BURN()).to.eq(buyburn);
            expect(await nft.MIZUCHI_PAYOUT_POOL()).to.eq(rewards);
            expect(await buyburn.MIZUCHI_PAYOUT_POOL()).to.eq(rewards);
            expect(await hoard.MIZUCHI_AUCTIONS()).to.eq(auctions);
        });
        it("Should revert handleMint calls", async function () {
            const { owner, user, token } = await loadFixture(deployFixture);
            await expect(token.connect(owner).handleMint(100n)).to.be.revertedWithCustomError(token, "Unauthorized");
            await expect(token.connect(user).handleMint(100n)).to.be.revertedWithCustomError(token, "Unauthorized");
        });
        it("Should revert distribute before trading enabled", async function () {
            const { user, token } = await loadFixture(mintStartFixture);
            await expect(token.connect(user).distribute()).to.be.revertedWithCustomError(token, "Prohibited");
        });
        it("Should revert finalize mint before trading enabled", async function () {
            const { user, token } = await loadFixture(mintStartFixture);
            await expect(token.connect(user).finalizeMint()).to.be.revertedWithCustomError(token, "MintActive");
        });
    });
    describe("LP Deploy", function () {
        async function performSwap(x28: IX28, token: Mizuchi, swapAmount: bigint, routerV3: ISwapRouter, user: any) {
            const amountOut = await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), swapAmount);
            await x28.connect(user).approve(routerV3, swapAmount);
            await expect(
                routerV3.connect(user).exactInputSingle({
                    tokenIn: x28,
                    tokenOut: token,
                    amountIn: swapAmount,
                    recipient: user,
                    amountOutMinimum: 0,
                    sqrtPriceLimitX96: 0n,
                    fee: POOL_FEE_1PERCENT,
                    deadline: await getDeadline(),
                })
            ).to.changeTokenBalance(token, user, amountOut);
            expect(amountOut).to.approximately(swapAmount, applyPercentage(swapAmount, 2));
            expect(await getQuoteExactInputSingle(X28_ADDRESS, token.target.toString(), 100n)).to.approximately(100, 2);
        }
        it("Should revert if not enough tokens accumulated", async function () {
            const { owner, nft, user, token } = await loadFixture(mintStartFixture);
            await nft.connect(user).mintWithX28(Array(3).fill(8));
            await expect(token.connect(owner).deployLP(0, 0, await getDeadline())).to.be.revertedWithCustomError(token, "MintActive");
        });
        it("Should deploy the LP with x28 only", async function () {
            const { owner, user, x28, buyburn, lpDeployer, lgndxBuyBurn, token, manager, routerV3 } = await loadFixture(lpRequirementMintedX28);

            const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
            const secondaryLpPool = applyPercentage(LP_POOL_SIZE, SECONDARY_LP_PERCENT);
            const genesisAmount = applyPercentage(LP_POOL_SIZE, GENESIS_PERCENT);
            const lgndXBuyBurnAmount = applyPercentage(LP_POOL_SIZE, LGNDX_BUY_BURN_PERCENT);
            const totalOut = mainLpPool * 2n + secondaryLpPool + genesisAmount + lgndXBuyBurnAmount;

            await expect(token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline())).to.changeTokenBalances(
                x28,
                [token, lpDeployer, lgndxBuyBurn, owner],
                [-totalOut, mainLpPool + secondaryLpPool, lgndXBuyBurnAmount, genesisAmount]
            );

            const lpTokenId = await buyburn.LP_ID();
            const poolAddress = await buyburn.X28_MIZUCHI_LP();
            expect(lpTokenId).to.be.greaterThan(0);
            expect(poolAddress).to.not.eq(ethers.ZeroAddress);
            expect(await token.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await x28.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await manager.balanceOf(buyburn)).to.eq(1);
            expect(await manager.ownerOf(lpTokenId)).to.eq(buyburn);

            expect(await token.tradingEnabled()).to.eq(true);
            await performSwap(x28, token, 100_000n * ethers.WeiPerEther, routerV3, user);
        });
        it("Should deploy the LP with TitanX only", async function () {
            const { owner, x28, titanX, buyburn, lpDeployer, lgndxBuyBurn, token, manager, routerV3, user } = await loadFixture(
                lpRequirementMintedTitanX
            );

            const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
            const secondaryLpPool = applyPercentage(LP_POOL_SIZE, SECONDARY_LP_PERCENT);
            const genesisAmount = applyPercentage(LP_POOL_SIZE, GENESIS_PERCENT);
            const lgndXBuyBurnAmount = applyPercentage(LP_POOL_SIZE, LGNDX_BUY_BURN_PERCENT);

            await expect(token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline())).to.changeTokenBalances(
                x28,
                [token, lpDeployer, lgndxBuyBurn, owner],
                [0, secondaryLpPool, lgndXBuyBurnAmount, genesisAmount]
            );
            expect(await titanX.balanceOf(token)).to.eq(0);
            expect(await titanX.balanceOf(lpDeployer)).to.eq(mainLpPool);
            const lpTokenId = await buyburn.LP_ID();
            const poolAddress = await buyburn.X28_MIZUCHI_LP();
            expect(lpTokenId).to.be.greaterThan(0);
            expect(poolAddress).to.not.eq(ethers.ZeroAddress);
            expect(await token.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await x28.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await manager.balanceOf(buyburn)).to.eq(1);
            expect(await manager.ownerOf(lpTokenId)).to.eq(buyburn);

            expect(await token.tradingEnabled()).to.eq(true);
            await performSwap(x28, token, 100_000n * ethers.WeiPerEther, routerV3, user);
        });
        it("Should deploy the LP with x28 + 15B TitanX", async function () {
            const { owner, user, x28, nft, titanX, buyburn, lpDeployer, lgndxBuyBurn, token, manager, routerV3 } = await loadFixture(
                lpRequirementMintedX28
            );
            const price = getTotalPrice([8]);
            await nft.connect(user).mintWithTitanX([8]);
            const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
            const secondaryLpPool = applyPercentage(LP_POOL_SIZE, SECONDARY_LP_PERCENT);
            const genesisAmount = applyPercentage(LP_POOL_SIZE, GENESIS_PERCENT);
            const lgndXBuyBurnAmount = applyPercentage(LP_POOL_SIZE, LGNDX_BUY_BURN_PERCENT);
            const totalOut = mainLpPool * 2n + secondaryLpPool + genesisAmount + lgndXBuyBurnAmount;

            await expect(token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline())).to.changeTokenBalances(
                x28,
                [token, lpDeployer, lgndxBuyBurn, owner],
                [-totalOut + price, mainLpPool + secondaryLpPool - price, lgndXBuyBurnAmount, genesisAmount]
            );
            expect(await titanX.balanceOf(lpDeployer)).to.eq(price);
        });
        it("Should deploy the LP with TitanX only - after presale, lower than 62.5B", async function () {
            const { owner, x28, titanX, buyburn, lpDeployer, lgndxBuyBurn, token, manager, routerV3, user } = await loadFixture(halfNftsMinted);

            const titanxBalance = await titanX.balanceOf(token);
            await expect(token.connect(owner).deployLP(0, 0, await getDeadline())).to.be.revertedWithCustomError(token, "MintActive");
            await time.increaseTo(MINT_END);

            const mainLpPool = applyPercentage(titanxBalance, MAIN_LP_PERCENT);
            const secondaryLpPool = applyPercentage(titanxBalance, SECONDARY_LP_PERCENT);
            const genesisAmount = applyPercentage(titanxBalance, GENESIS_PERCENT);
            const lgndXBuyBurnAmount = applyPercentage(titanxBalance, LGNDX_BUY_BURN_PERCENT);

            await expect(token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline())).to.changeTokenBalances(
                x28,
                [token, lpDeployer, lgndxBuyBurn, owner],
                [0, secondaryLpPool, lgndXBuyBurnAmount, genesisAmount]
            );
            expect(await titanX.balanceOf(token)).to.eq(0);
            expect(await titanX.balanceOf(lpDeployer)).to.eq(mainLpPool);
            const lpTokenId = await buyburn.LP_ID();
            const poolAddress = await buyburn.X28_MIZUCHI_LP();
            expect(lpTokenId).to.be.greaterThan(0);
            expect(poolAddress).to.not.eq(ethers.ZeroAddress);
            expect(await token.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await x28.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await manager.balanceOf(buyburn)).to.eq(1);
            expect(await manager.ownerOf(lpTokenId)).to.eq(buyburn);

            expect(await token.tradingEnabled()).to.eq(true);
            await token.finalizeMint();
            await performSwap(x28, token, 100_000n * ethers.WeiPerEther, routerV3, user);
        });
        it("Should deploy the LP with one already in place", async function () {
            const { owner, user2, x28, titanX, buyburn, lpDeployer, lgndxBuyBurn, token, manager, routerV3, user } = await loadFixture(
                lpRequirementMintedTitanX
            );
            let token0 = x28.target;
            let token1 = token.target;
            if (token0 > token1) {
                token0 = token.target;
                token1 = x28.target;
            }
            await manager.connect(user2).createAndInitializePoolIfNecessary(token0, token1, POOL_FEE_1PERCENT, 79228162514264337593543950336n);

            const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
            const secondaryLpPool = applyPercentage(LP_POOL_SIZE, SECONDARY_LP_PERCENT);
            const genesisAmount = applyPercentage(LP_POOL_SIZE, GENESIS_PERCENT);
            const lgndXBuyBurnAmount = applyPercentage(LP_POOL_SIZE, LGNDX_BUY_BURN_PERCENT);

            await expect(token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline())).to.changeTokenBalances(
                x28,
                [token, lpDeployer, lgndxBuyBurn, owner],
                [0, secondaryLpPool, lgndXBuyBurnAmount, genesisAmount]
            );
            expect(await titanX.balanceOf(token)).to.eq(0);
            const lpTokenId = await buyburn.LP_ID();
            const poolAddress = await buyburn.X28_MIZUCHI_LP();
            expect(lpTokenId).to.be.greaterThan(0);
            expect(poolAddress).to.not.eq(ethers.ZeroAddress);
            expect(await token.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await x28.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await manager.balanceOf(buyburn)).to.eq(1);
            expect(await manager.ownerOf(lpTokenId)).to.eq(buyburn);

            expect(await token.tradingEnabled()).to.eq(true);
            await performSwap(x28, token, 100_000n * ethers.WeiPerEther, routerV3, user);
        });
        it("Should deploy the LP with one already in place and funded with x28", async function () {
            const { owner, user2, x28, titanX, buyburn, lpDeployer, lgndxBuyBurn, token, manager, routerV3, user, factoryV3 } = await loadFixture(
                lpRequirementMintedTitanX
            );
            let token0 = x28.target;
            let token1 = token.target;
            if (token0 > token1) {
                token0 = token.target;
                token1 = x28.target;
            }
            await manager.connect(user2).createAndInitializePoolIfNecessary(token0, token1, POOL_FEE_1PERCENT, 79228162514264337593543950336n);
            const _poolAddress = await factoryV3.getPool(token0, token1, POOL_FEE_1PERCENT);
            expect(_poolAddress).to.not.eq(ethers.ZeroAddress);
            const additionalAmount = ethers.parseEther("100000");
            await x28.connect(user).transfer(_poolAddress, additionalAmount);

            const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);

            await token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline());

            const lpTokenId = await buyburn.LP_ID();
            const poolAddress = await buyburn.X28_MIZUCHI_LP();
            expect(lpTokenId).to.be.greaterThan(0);
            expect(poolAddress).to.not.eq(ethers.ZeroAddress);
            expect(await token.balanceOf(poolAddress)).to.eq(mainLpPool);
            expect(await x28.balanceOf(poolAddress)).to.eq(mainLpPool + additionalAmount);
            expect(await manager.balanceOf(buyburn)).to.eq(1);
            expect(await manager.ownerOf(lpTokenId)).to.eq(buyburn);

            expect(await token.tradingEnabled()).to.eq(true);
            await performSwap(x28, token, 100_000n * ethers.WeiPerEther, routerV3, user);
        });
    });
    describe("Distribution", function () {
        it("Should distribute tokens and revert on no balance", async function () {
            const { owner, x28, user, token, titanX, buyburn, lgndxBuyBurn } = await loadFixture(lpDeployedFixture);
            const titanxBalance = 100_000_000n * ethers.WeiPerEther;
            await titanX.connect(user).transfer(token, titanxBalance);
            const x28Balance = await x28.balanceOf(token);
            const totalBalance = titanxBalance + x28Balance;

            const lgndXBuyBurnAmount = applyPercentage(totalBalance, LGNDX_BUY_BURN_PERCENT);
            const genesisAmount = applyPercentage(totalBalance, GENESIS_PERCENT);
            const buyBurnAmount = totalBalance - lgndXBuyBurnAmount - genesisAmount;

            await expect(token.connect(user).distribute()).to.changeTokenBalances(
                x28,
                [token, buyburn, owner, lgndxBuyBurn],
                [-x28Balance, buyBurnAmount, genesisAmount, lgndXBuyBurnAmount]
            );
            expect(await titanX.balanceOf(token)).to.eq(0);
            await expect(token.connect(user).distribute()).to.be.revertedWithCustomError(token, "NoAllocation");
        });
        it("Should distribute x28 only", async function () {
            const { owner, x28, user, token, buyburn, lgndxBuyBurn } = await loadFixture(lpDeployedFixture);
            const x28Balance = await x28.balanceOf(token);

            const lgndXBuyBurnAmount = applyPercentage(x28Balance, LGNDX_BUY_BURN_PERCENT);
            const genesisAmount = applyPercentage(x28Balance, GENESIS_PERCENT);
            const buyBurnAmount = x28Balance - lgndXBuyBurnAmount - genesisAmount;

            await expect(token.connect(user).distribute()).to.changeTokenBalances(
                x28,
                [token, buyburn, owner, lgndxBuyBurn],
                [-x28Balance, buyBurnAmount, genesisAmount, lgndXBuyBurnAmount]
            );
        });
        it("Should distribute titanX only", async function () {
            const { owner, x28, titanX, user, token, buyburn, lgndxBuyBurn } = await loadFixture(lpDeployedFixture);
            await token.distribute();
            const titanxBalance = 100_000_000n * ethers.WeiPerEther;
            await titanX.connect(user).transfer(token, titanxBalance);
            expect(await x28.balanceOf(token)).to.eq(0);

            const lgndXBuyBurnAmount = applyPercentage(titanxBalance, LGNDX_BUY_BURN_PERCENT);
            const genesisAmount = applyPercentage(titanxBalance, GENESIS_PERCENT);
            const buyBurnAmount = titanxBalance - lgndXBuyBurnAmount - genesisAmount;

            await expect(token.connect(user).distribute()).to.changeTokenBalances(
                x28,
                [token, buyburn, owner, lgndxBuyBurn],
                [0, buyBurnAmount, genesisAmount, lgndXBuyBurnAmount]
            );
            expect(await titanX.balanceOf(token)).to.eq(0);
        });
    });
    describe("Finalize Mint", function () {
        it("Should revert before lp deployed", async function () {
            const { user, owner, token } = await loadFixture(nftsMinted);
            await time.increaseTo(MINT_END);
            await expect(token.connect(user).finalizeMint()).to.be.revertedWithCustomError(token, "Prohibited");
            const mainLpPool = applyPercentage(LP_POOL_SIZE, MAIN_LP_PERCENT);
            await token.connect(owner).deployLP(mainLpPool, mainLpPool, await getDeadline());
            await token.connect(user).finalizeMint();
        });
        it("Should correctly finalize mint", async function () {
            const { user, token, hoard } = await loadFixture(lpDeployedFixture);
            await expect(token.connect(user).finalizeMint()).to.be.revertedWithCustomError(token, "MintActive");
            await time.increaseTo(MINT_END);
            const totalSupply = await token.totalSupply();
            const auctionsSeedAmount = applyPercentage(totalSupply, AUCTIONS_SEED_PERCENT);
            await expect(token.connect(user).finalizeMint()).to.changeTokenBalance(token, hoard, auctionsSeedAmount);
            expect(await token.totalSupply()).to.eq(totalSupply + auctionsSeedAmount);
            await expect(token.connect(user).finalizeMint()).to.be.revertedWithCustomError(token, "Prohibited");
        });
    });
});
