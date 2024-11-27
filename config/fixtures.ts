import { loadFixture, time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { ethers } from "hardhat";
import {
    BLAZE_ADDRESS,
    BLAZE_DIAMOND_HAND,
    BLAZE_HOLDER,
    BLAZE_STAKING,
    CYCLE_COOLDOWN,
    CYCLE_COOLDOWN_DAYS,
    E280_ADDRESS,
    E280_ADMIN,
    E280_HOLDER,
    FLUX_ADDRESS,
    FLUX_HOLDER,
    FLUX_STAKING,
    HELIOS_ADDRESS,
    HELIOS_ADMIN,
    HELIOS_HOLDER,
    HYPER_ADDRESS,
    HYPER_HOLDER,
    OVER_LIMIT,
    POOL_FEE_1PERCENT,
    PRESALE_PERIOD,
    TITANX_ADDRESS,
    TITANX_HOLDER,
    UNDER_LIMIT,
    UNISWAP_V2_FACTORY,
    UNISWAP_V3_ROUTER,
    WETH_ADDRESS,
    X28_ADDRESS,
} from "./constants";
import {
    applySlippage,
    calculateBPS,
    calculatePercentage,
    fundWallet,
    generateSequence,
    getDeadline,
    getQuoteExactInputSingle,
    getQuoteV2,
    passDays,
} from "./utils";

export async function deployFixture() {
    const [deployer, owner, user, user2, dev1, dev2] = await ethers.getSigners();

    const e280Admin = await ethers.getImpersonatedSigner(E280_ADMIN);
    const heliosAdmin = await ethers.getImpersonatedSigner(HELIOS_ADMIN);

    /// Tokens
    const weth = await ethers.getContractAt("IWETH9", WETH_ADDRESS);
    const titanX = await ethers.getContractAt("ITITANX", TITANX_ADDRESS);
    const x28 = await ethers.getContractAt("IX28", X28_ADDRESS);
    const hyper = await ethers.getContractAt("IHyper", HYPER_ADDRESS);
    const helios = await ethers.getContractAt("IHelios", HELIOS_ADDRESS);
    const blaze = await ethers.getContractAt("IERC20", BLAZE_ADDRESS);
    const flux = await ethers.getContractAt("IERC20", FLUX_ADDRESS);
    const e280 = await ethers.getContractAt("IElement280", E280_ADDRESS);

    const factoryV2 = await ethers.getContractAt("IUniswapV2Factory", UNISWAP_V2_FACTORY);
    const routerV3 = await ethers.getContractAt("ISwapRouter", UNISWAP_V3_ROUTER);

    const distributeFactory = await ethers.getContractFactory("DevDistribute");
    const developer = await distributeFactory.deploy([dev1, dev2]);

    const staxFactory = await ethers.getContractFactory("Stax");
    const stax = await staxFactory.deploy(owner);

    const nftFactory = await ethers.getContractFactory("StaxNFT");
    const nft = await nftFactory.deploy(owner, "contractURI", "baseURI", stax);

    const bankFactory = await ethers.getContractFactory("StaxBank");
    const bank = await bankFactory.deploy(owner);

    const buyburnFactory = await ethers.getContractFactory("StaxBuyBurn");
    const buyburn = await buyburnFactory.deploy(owner, stax);

    const vaultFactory = await ethers.getContractFactory("StaxVault");
    const vault = await vaultFactory.deploy(owner, stax, buyburn, developer);

    const titanStaxFactory = await ethers.getContractFactory("TitanXStax");
    const titanStax = await titanStaxFactory.deploy(owner, vault);

    const hyperStaxFactory = await ethers.getContractFactory("HyperStax");
    const hyperStax = await hyperStaxFactory.deploy(owner, buyburn);

    const heliosStaxFactory = await ethers.getContractFactory("HeliosStax");
    const heliosStax = await heliosStaxFactory.deploy(owner, vault);

    const blazeStaxFactory = await ethers.getContractFactory("BlazeStax");
    const blazeStax = await blazeStaxFactory.deploy(owner, vault);
    const blazeStaking = await ethers.getContractAt("IBlazeStaking", BLAZE_STAKING);
    const blazeDiamond = await ethers.getContractAt("IBlazeDiamondHand", BLAZE_DIAMOND_HAND);

    const fluxStaxFactory = await ethers.getContractFactory("FluxStax");
    const fluxStax = await fluxStaxFactory.deploy(owner, vault);
    const fluxStaking = await ethers.getContractAt("IFluxStaking", FLUX_STAKING);

    const userTitanXBalance = await fundWallet(titanX, TITANX_HOLDER, user);
    const userHyperBalance = await fundWallet(hyper, HYPER_HOLDER, user);
    const userHeliosBalance = await fundWallet(helios, HELIOS_HOLDER, user);
    const userBlazeBalance = await fundWallet(blaze, BLAZE_HOLDER, user);
    const userFluxBalance = await fundWallet(flux, FLUX_HOLDER, user);
    const userE280Balance = await fundWallet(e280, E280_HOLDER, user);

    await e280.connect(e280Admin).setWhitelistTo(vault, true);
    await e280.connect(e280Admin).setWhitelistFrom(vault, true);
    await e280.connect(e280Admin).setWhitelistTo(buyburn, true);
    await e280.connect(e280Admin).setWhitelistFrom(buyburn, true);

    return {
        stax,
        nft,
        titanStax,
        hyperStax,
        heliosStax,
        blazeStax,
        fluxStax,
        weth,
        titanX,
        x28,
        hyper,
        helios,
        blaze,
        flux,
        e280,
        deployer,
        owner,
        developer,
        user,
        user2,
        dev1,
        dev2,
        vault,
        bank,
        buyburn,
        blazeStaking,
        blazeDiamond,
        fluxStaking,
        e280Admin,
        heliosAdmin,
        factoryV2,
        routerV3,
        userTitanXBalance,
        userHyperBalance,
        userHeliosBalance,
        userBlazeBalance,
        userFluxBalance,
        userE280Balance,
    };
}

/// TOKEN ////

export async function presaleStartFixture() {
    const data = await loadFixture(deployFixture);
    const { titanX, user, owner, nft, stax, vault, buyburn, bank, titanStax } = data;

    await titanX.connect(user).approve(nft, ethers.MaxUint256);
    await titanX.connect(user).approve(stax, ethers.MaxUint256);

    await stax.connect(owner).setProtocolAddresses(nft, vault, bank, buyburn);
    await nft.connect(owner).setTitanXStaking(titanStax);
    await stax.connect(owner).startMint();

    return { ...data };
}

export async function lpPurchaseFixture100B() {
    const data = await loadFixture(presaleStartFixture);
    const { user, owner, stax } = data;

    await stax.connect(user).purchaseWithTitanX(OVER_LIMIT);
    await stax.connect(owner).startLpPurchases(true, 0, 0);
    const lpPoolSize = await stax.lpPool();

    return { ...data, lpPoolSize };
}

export async function lpPurchaseFixture10Purchases() {
    const data = await loadFixture(presaleStartFixture);
    const { user, owner, stax } = data;

    await stax.connect(user).purchaseWithTitanX(OVER_LIMIT);
    await stax.connect(owner).setPurchasesRequired(10);
    await stax.connect(owner).startLpPurchases(true, 0, 0);
    const lpPoolSize = await stax.lpPool();

    return { ...data, lpPoolSize };
}

export async function lpPurchaseFixtureUnder100B() {
    const data = await loadFixture(presaleStartFixture);
    const { user, owner, stax } = data;

    await stax.connect(user).purchaseWithTitanX(UNDER_LIMIT);
    await passDays(PRESALE_PERIOD);
    await stax.connect(owner).startLpPurchases(true, 0, 0);
    const lpPoolSize = await stax.lpPool();

    return { ...data, lpPoolSize };
}

export async function purchasesMadeFixture() {
    const data = await loadFixture(lpPurchaseFixture100B);
    const { stax, owner, lpPoolSize, e280, e280Admin } = data;
    const purchasesRequired = await stax.purchasesRequired();
    const amountIn = lpPoolSize / purchasesRequired;
    for (let i = 0; i < Number(purchasesRequired); i++) {
        const amountOut = await getQuoteV2(TITANX_ADDRESS, E280_ADDRESS, amountIn, false);
        const amountOutAfterTax = amountOut - calculatePercentage(amountOut, 4);
        const deadline = await getDeadline();
        const minAmountOut = applySlippage(amountOutAfterTax);
        await stax.connect(owner).purchaseTokenForLP(minAmountOut, deadline);
    }
    await e280.connect(e280Admin).setWhitelistFrom(stax, true);
    return data;
}

export async function e280LiquidityAddedFixture() {
    const data = await loadFixture(purchasesMadeFixture);
    const { stax, owner } = data;
    const deadline = await getDeadline();
    await stax.connect(owner).addE280Liquidity(0, 0, deadline);
    return data;
}

export async function tradingEnabledFixture() {
    const data = await loadFixture(e280LiquidityAddedFixture);
    const { stax, owner } = data;
    await stax.connect(owner).deployStaxLP();
    return data;
}

//// NFT ////

export async function nftSoldFixture() {
    const data = await loadFixture(presaleStartFixture);
    const { nft, user } = data;
    await nft.connect(user).mintWithTitanX([1, 2, 3, 4, 5, 6]);

    return data;
}

export async function nftFirstBurnFixture() {
    const data = await loadFixture(nftSoldFixture);
    const { user, titanX, vault } = data;
    await passDays(CYCLE_COOLDOWN_DAYS);
    await titanX.connect(user).transfer(vault, 200_000_000n * ethers.WeiPerEther);
    await vault.updateCycle(0, 0);
    await passDays(CYCLE_COOLDOWN_DAYS);
    await titanX.connect(user).transfer(vault, 200_000_000n * ethers.WeiPerEther);
    await vault.updateCycle(0, 0);

    return data;
}

//// BUY & BURN ////

export async function buyBurnFixture() {
    const data = await loadFixture(tradingEnabledFixture);
    const { buyburn, user, owner } = data;
    await buyburn.connect(owner).setWhitelisted([user, owner], true);
    const incentiveFeeBPS = await buyburn.incentiveFeeBps();
    const capPerSwapE280 = await buyburn.capPerSwapE280();
    const capPerSwapX28 = await buyburn.capPerSwapX28();
    const interval = await buyburn.buyBurnInterval();

    return { ...data, incentiveFeeBPS, capPerSwapE280, capPerSwapX28, interval };
}

//// VAULT ////

export async function vaultFixture() {
    const data = await loadFixture(presaleStartFixture);
    const { vault, titanX, user, nft } = data;
    const deadline = await getDeadline();
    await nft.connect(user).mintWithEth(Array(10).fill(6).concat([1, 2, 3, 4, 5]), deadline, { value: ethers.parseEther("50") });
    const incentiveFeeBPS = await vault.incentiveFeeBPS();
    const maxSwapValue = await vault.maxSwapValue();
    const userTitanXBalance = await titanX.balanceOf(user);

    return { ...data, incentiveFeeBPS, maxSwapValue, userTitanXBalance };
}

export async function firstCycleTitanFixture() {
    const data = await loadFixture(vaultFixture);
    await passDays(CYCLE_COOLDOWN_DAYS);

    return { ...data };
}

export async function x28FavourablePriceFixture() {
    const data = await loadFixture(firstCycleTitanFixture);
    const { vault, x28, titanX, user, userTitanXBalance, routerV3 } = data;
    const balance = userTitanXBalance / 2n;
    await titanX.connect(user).approve(x28, balance);
    await x28.connect(user).mintX28withTitanX(balance);
    await x28.connect(user).approve(routerV3, balance);
    const swapDeadline = await getDeadline();
    await routerV3.connect(user).exactInputSingle({
        tokenIn: X28_ADDRESS,
        tokenOut: TITANX_ADDRESS,
        fee: POOL_FEE_1PERCENT,
        recipient: user.address,
        deadline: swapDeadline,
        amountIn: userTitanXBalance / 2n,
        amountOutMinimum: 0n,
        sqrtPriceLimitX96: 0,
    });
    return data;
}

export async function twoCyclesPassed() {
    const data = await loadFixture(vaultFixture);
    const { user, titanX, vault } = data;
    await passDays(CYCLE_COOLDOWN_DAYS);
    await titanX.connect(user).transfer(vault, 200_000_000n * ethers.WeiPerEther);
    await vault.updateCycle(0, 0);
    await passDays(CYCLE_COOLDOWN_DAYS);
    await titanX.connect(user).transfer(vault, 200_000_000n * ethers.WeiPerEther);
    await vault.updateCycle(0, 0);

    return data;
}

//// TITANX ////

export async function titanXStakingFixture() {
    const data = await loadFixture(deployFixture);
    const { titanStax, user, titanX } = data;
    const activeInstanceAddress = await titanStax.activeInstance();
    const activeInstance = await ethers.getContractAt("TitanXStaxInstance", activeInstanceAddress);
    const startBalance = ethers.parseEther("1000000000");
    await titanX.connect(user).transfer(titanStax, startBalance);
    const incentiveFeeBPS = await titanStax.stakeIncentiveFeeBPS();
    return { ...data, activeInstance, startBalance, incentiveFeeBPS };
}

//// HYPER ////

export async function hyperSwappingFixture() {
    const data = await loadFixture(deployFixture);
    const { hyperStax, user, titanX, owner } = data;
    const activeInstanceAddress = await hyperStax.activeInstance();
    const activeInstance = await ethers.getContractAt("HyperStaxInstance", activeInstanceAddress);
    const startBalance = ethers.parseEther("1000000000");
    await titanX.connect(user).transfer(hyperStax, startBalance);
    const incentiveFeeBPS = await hyperStax.stakeIncentiveFeeBPS();
    await hyperStax.connect(owner).setDistributionWhitelist([user], true);

    return { ...data, activeInstance, startBalance, incentiveFeeBPS };
}

export async function hyperStakingFixture() {
    const data = await loadFixture(hyperSwappingFixture);
    const { hyperStax, user, startBalance, incentiveFeeBPS } = data;
    const incentive = calculateBPS(startBalance, incentiveFeeBPS);
    const amountOut = await getQuoteExactInputSingle(TITANX_ADDRESS, HYPER_ADDRESS, startBalance - incentive, false);
    const minAmountOut = applySlippage(amountOut);
    const deadline = await getDeadline();
    await hyperStax.connect(user).swap(minAmountOut, deadline);

    return { ...data };
}

export async function hyperDistributionFixture() {
    const data = await loadFixture(hyperSwappingFixture);
    const { hyperStax, user, startBalance, incentiveFeeBPS, titanX, hyper } = data;
    for (let i = 0; i < 10; i++) {
        const incentive = calculateBPS(startBalance, incentiveFeeBPS);
        const amountOut = await getQuoteExactInputSingle(TITANX_ADDRESS, HYPER_ADDRESS, startBalance - incentive, false);
        const minAmountOut = applySlippage(amountOut);
        const deadline = await getDeadline();
        await hyperStax.connect(user).swap(minAmountOut, deadline);
        await hyperStax.stake();
        await passDays(7);
        await titanX.connect(user).transfer(hyperStax, startBalance);
    }
    await passDays(100);
    await hyper.triggerPayouts();

    return { ...data };
}

//// HELIOS ////

export async function heliosSwappingFixture() {
    const data = await loadFixture(deployFixture);
    const { heliosStax, user, titanX, helios, heliosAdmin } = data;
    const activeInstanceAddress = await heliosStax.activeInstance();
    const activeInstance = await ethers.getContractAt("HeliosStaxInstance", activeInstanceAddress);
    const startBalance = ethers.parseEther("1000000000");
    await titanX.connect(user).transfer(heliosStax, startBalance);
    const incentiveFeeBPS = await heliosStax.stakeIncentiveFeeBPS();
    const claimIncentiveFeeBPS = await heliosStax.claimIncentiveFeeBPS();

    await user.sendTransaction({ to: heliosAdmin, value: 1n * ethers.WeiPerEther });
    await helios.connect(heliosAdmin).whiteList(activeInstance, true);
    await helios.connect(heliosAdmin).whiteList(heliosStax, true);

    return { ...data, activeInstance, startBalance, incentiveFeeBPS, claimIncentiveFeeBPS };
}

export async function heliosStakingFixture() {
    const data = await loadFixture(heliosSwappingFixture);
    const { heliosStax, user, startBalance, incentiveFeeBPS } = data;
    const incentive = calculateBPS(startBalance, incentiveFeeBPS);
    const amountOut = await getQuoteExactInputSingle(TITANX_ADDRESS, HELIOS_ADDRESS, startBalance - incentive, false);
    const minAmountOut = applySlippage(amountOut);
    const deadline = await getDeadline();
    await heliosStax.connect(user).swap(minAmountOut, deadline);

    return { ...data };
}

export async function heliosDistributionFixture() {
    const data = await loadFixture(heliosSwappingFixture);
    const { heliosStax, user, startBalance, incentiveFeeBPS, titanX, helios } = data;
    for (let i = 0; i < 10; i++) {
        const incentive = calculateBPS(startBalance, incentiveFeeBPS);
        const amountOut = await getQuoteExactInputSingle(TITANX_ADDRESS, HELIOS_ADDRESS, startBalance - incentive, false);
        const minAmountOut = applySlippage(amountOut);
        const deadline = await getDeadline();
        await heliosStax.connect(user).swap(minAmountOut, deadline);
        await heliosStax.stake();
        await passDays(7);
        await titanX.connect(user).transfer(heliosStax, startBalance);
    }
    await passDays(100);
    await helios.triggerPayouts();

    return { ...data };
}

//// BLAZE ////

export async function blazeSwappingFixture() {
    const data = await loadFixture(deployFixture);
    const { blazeStax, user, titanX, owner } = data;
    const startBalance = ethers.parseEther("1000000000");
    await titanX.connect(user).transfer(blazeStax, startBalance);
    const incentiveFeeBPS = await blazeStax.stakeIncentiveFeeBPS();

    await blazeStax.connect(owner).setSwapWhitelist([user], true);

    return { ...data, startBalance, incentiveFeeBPS };
}

export async function blazeStakingFixture() {
    const data = await loadFixture(blazeSwappingFixture);
    const { blazeStax, user, startBalance, incentiveFeeBPS } = data;
    const incentive = calculateBPS(startBalance, incentiveFeeBPS);
    const amountOut = await getQuoteV2(TITANX_ADDRESS, BLAZE_ADDRESS, startBalance - incentive, false);
    const minAmountOut = applySlippage(amountOut);
    const deadline = await getDeadline();
    await blazeStax.connect(user).swap(minAmountOut, deadline);

    return { ...data };
}

export async function blazeDistributionFixture() {
    const data = await loadFixture(blazeSwappingFixture);
    const { blazeStax, user, startBalance, incentiveFeeBPS, titanX, blazeStaking } = data;
    for (let i = 0; i < 10; i++) {
        const incentive = calculateBPS(startBalance, incentiveFeeBPS);
        const amountOut = await getQuoteV2(TITANX_ADDRESS, BLAZE_ADDRESS, startBalance - incentive, false);
        const minAmountOut = applySlippage(amountOut);
        const deadline = await getDeadline();
        await blazeStax.connect(user).swap(minAmountOut, deadline);
        await blazeStax.stake();
        await passDays(7);
        await titanX.connect(user).transfer(blazeStax, startBalance);
    }
    await passDays(100);
    await blazeStaking.distributeFeeRewardsForAll();

    return { ...data };
}

//// FLUX ////

export async function fluxSwappingFixture() {
    const data = await loadFixture(deployFixture);
    const { fluxStax, user, titanX } = data;
    const startBalance = ethers.parseEther("1000000000");
    await titanX.connect(user).transfer(fluxStax, startBalance);
    const incentiveFeeBPS = await fluxStax.stakeIncentiveFeeBPS();

    return { ...data, startBalance, incentiveFeeBPS };
}

export async function fluxStakingFixture() {
    const data = await loadFixture(fluxSwappingFixture);
    const { fluxStax, user, startBalance, incentiveFeeBPS } = data;
    const incentive = calculateBPS(startBalance, incentiveFeeBPS);
    const amountOut = await getQuoteExactInputSingle(TITANX_ADDRESS, FLUX_ADDRESS, startBalance - incentive, false);
    const minAmountOut = applySlippage(amountOut);
    const deadline = await getDeadline();
    await fluxStax.connect(user).swap(minAmountOut, deadline);

    return { ...data };
}

export async function fluxDistributionFixture() {
    const data = await loadFixture(fluxSwappingFixture);
    const { fluxStax, user, startBalance, incentiveFeeBPS, titanX, fluxStaking } = data;
    for (let i = 0; i < 10; i++) {
        const incentive = calculateBPS(startBalance, incentiveFeeBPS);
        const amountOut = await getQuoteExactInputSingle(TITANX_ADDRESS, FLUX_ADDRESS, startBalance - incentive, false);
        const minAmountOut = applySlippage(amountOut);
        const deadline = await getDeadline();
        await fluxStax.connect(user).swap(minAmountOut, deadline);
        await fluxStax.stake();
        await passDays(7);
        await titanX.connect(user).transfer(fluxStax, startBalance);
    }
    await passDays(100);
    await fluxStaking.updateRewardsIfNecessary();
    const stakeIds = generateSequence(10, 4082);

    return { ...data, stakeIds };
}

//// BANK ////

export async function bankFixture() {
    const data = await loadFixture(deployFixture);
    const { bank, titanX, titanStax, heliosStax, fluxStax, blazeStax, hyperStax, owner, user } = data;
    const addresses = [titanStax.target, heliosStax.target, fluxStax.target, blazeStax.target, hyperStax.target];
    const percentages = [5000n, 1000n, 2000n, 1000n, 1000n];
    const startBalance = ethers.parseEther("1000000000");
    await bank.connect(owner).enableNewDistributionToken(titanX, addresses, percentages);
    await titanX.connect(user).transfer(bank, startBalance);
    const incentiveFeeBPS = await bank.incentiveFeeBPS();

    return { ...data, addresses, percentages, startBalance, incentiveFeeBPS };
}
