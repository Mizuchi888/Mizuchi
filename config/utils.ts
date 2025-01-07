import quoterV2Abi from "@uniswap/v3-periphery/artifacts/contracts/interfaces/IQuoterV2.sol/IQuoterV2.json";
import { time } from "@nomicfoundation/hardhat-toolbox/network-helpers";
import { ethers, network } from "hardhat";
import { QUOTER_V3_ADDRESS, POOL_FEE_1PERCENT, SLIPPAGE, DEBUG } from "./constants";

export function getTotalPrice(tiers: number[]) {
    let total = 0n;
    for (let i = 0; i < tiers.length; i++) {
        const tier = tiers[i];
        total += getTierPrice(tier);
    }
    return total;
}

function getTierPrice(tier: number): bigint {
    switch (tier) {
        case 1:
            return 10_000_000n * ethers.WeiPerEther;
        case 2:
            return 50_000_000n * ethers.WeiPerEther;
        case 3:
            return 100_000_000n * ethers.WeiPerEther;
        case 4:
            return 500_000_000n * ethers.WeiPerEther;
        case 5:
            return 1_000_000_000n * ethers.WeiPerEther;
        case 6:
            return 5_000_000_000n * ethers.WeiPerEther;
        case 7:
            return 10_000_000_000n * ethers.WeiPerEther;
        case 8:
            return 15_000_000_000n * ethers.WeiPerEther;
        default:
            throw new Error("Invalid tier");
    }
}
export function getTierMultiplier(tier: number): bigint {
    switch (tier) {
        case 1:
            return 1n;
        case 2:
            return 5n;
        case 3:
            return 10n;
        case 4:
            return 50n;
        case 5:
            return 100n;
        case 6:
            return 500n;
        case 7:
            return 1000n;
        case 8:
            return 1500n;
        default:
            throw new Error("Invalid tier");
    }
}

export async function makeSnapshot() {
    return await network.provider.send("evm_snapshot");
}

export async function revertSnaphsot(snaphot: any) {
    await network.provider.send("evm_revert", [snaphot]);
    return makeSnapshot();
}

export function generateSequence(num: number, start: number = 1) {
    return Array.from({ length: num }, (_, i) => i + start);
}

export async function getDeadline(seconds: number = 100) {
    const timestamp = await time.latest();
    return timestamp + seconds;
}

export function createRandomTierArray(size: number, maxValue = 8) {
    return Array.from({ length: size }, () => Math.floor(Math.random() * maxValue) + 1);
}

export function applyPercentage(amount: bigint, percentage: number | bigint) {
    return (amount * BigInt(percentage)) / 100n;
}

export function applySlippage(amount: bigint) {
    return applyPercentage(amount, 100 - SLIPPAGE);
}

export function applyMaxAmountSlippage(amount: bigint) {
    return applyPercentage(amount, 100 + SLIPPAGE);
}

export function applyBPS(amount: bigint, bps: number | bigint) {
    return (amount * BigInt(bps)) / 10000n;
}

export async function passDays(days: number, delta: number = 0) {
    await time.increase(86400 * days + delta);
}

export async function passHours(hours: number, delta: number = 0) {
    await time.increase(3600 * hours + delta);
}

export async function fundWallet(token: any, userFrom: string, userTo: any) {
    const user = await ethers.getImpersonatedSigner(userFrom);
    await userTo.sendTransaction({ value: ethers.parseEther("0.5"), to: user });
    const balance = await token.balanceOf(user);
    await token.connect(user).transfer(userTo, balance);
    const newBalance = await token.balanceOf(userTo);
    if (newBalance === 0n) throw new Error(`Zero balance for user ...${userFrom.slice(-5)}`);
    return newBalance;
}

export async function getQuoteExactOutputSingle(tokenIn: string, tokenOut: string, amountOut: bigint, showValues: boolean = false): Promise<bigint> {
    const data = {
        tokenIn: tokenIn,
        tokenOut: tokenOut,
        amount: amountOut,
        fee: POOL_FEE_1PERCENT,
        sqrtPriceLimitX96: 0n,
    };
    const quoterV2 = new ethers.Contract(QUOTER_V3_ADDRESS, quoterV2Abi.abi, ethers.provider);
    const [amountIn, sqrtPriceX96AfterList, _initializedTicksCrossedList, gasEstimate] = await quoterV2.quoteExactOutputSingle.staticCallResult(data);
    if (showValues || DEBUG) {
        console.log("Amount Out:", formatTokenString(amountOut));
        console.log("Estimated Amount In:", formatTokenString(amountIn));
    }

    return amountIn;
}
export async function getQuoteExactInputSingle(tokenIn: string, tokenOut: string, amountIn: bigint, showValues: boolean = false): Promise<bigint> {
    const data = {
        tokenIn: tokenIn,
        tokenOut: tokenOut,
        amountIn: amountIn,
        fee: POOL_FEE_1PERCENT,
        sqrtPriceLimitX96: 0n,
    };
    const quoterV2 = new ethers.Contract(QUOTER_V3_ADDRESS, quoterV2Abi.abi, ethers.provider);
    const [amountOut, sqrtPriceX96AfterList, _initializedTicksCrossedList, gasEstimate] = await quoterV2.quoteExactInputSingle.staticCallResult(data);
    if (showValues || DEBUG) {
        console.log("Amount In:", formatTokenString(amountIn));
        console.log("Estimated Amount Out:", formatTokenString(amountOut));
    }

    return amountOut;
}

export function formatTokenString(value_: string | bigint) {
    const value = typeof value_ === "string" ? ethers.parseEther(value_) : value_;
    if (value === 0n) return "0";
    const lowerLimit = 1n * 10n ** 15n; // 0.001 ETH in Wei
    if (value > 0 && value < lowerLimit) {
        return "<0.001";
    }
    const numberString = ethers.formatEther(value);
    const [whole, decimal] = numberString.split(".");

    let reversedWhole = whole.split("").reverse().join("");
    let spacedWhole = reversedWhole.match(/.{1,3}/g)!.join(",");
    let formattedWhole = spacedWhole.split("").reverse().join("");

    let formattedDecimal = decimal ? (decimal !== "0" ? "." + decimal.slice(0, 3) : "") : "";
    if (formattedDecimal === ".000") formattedDecimal = "";
    return formattedWhole + formattedDecimal;
}

export async function calculateOptimalLiquidityFromPool(
    mziBalance: bigint,
    mziAddress: string,
    titanxBalance: bigint,
    titanxAddress: string,
    poolAddress: string
): Promise<{ amountDesiredMzi: bigint; amountDesiredTitanX: bigint }> {
    const poolContract = await ethers.getContractAt("IUniswapV3Pool", poolAddress);

    // Fetch token0 and token1 from the pool
    const token0 = await poolContract.token0();
    const token1 = await poolContract.token1();

    // Determine if MZI is token0 or token1
    const isMziToken0 = token0.toLowerCase() === mziAddress.toLowerCase();

    // Fetch the current sqrtPriceX96 from the pool
    const slot0 = await poolContract.slot0();
    const sqrtPriceX96 = slot0[0]; // Extract sqrtPriceX96 as bigint

    // Calculate current price: token1 per token0
    const priceMultiplier = 2n ** 96n;

    // Assign balances based on token order
    let token0Balance: bigint, token1Balance: bigint;
    if (isMziToken0) {
        token0Balance = mziBalance;
        token1Balance = titanxBalance;
    } else {
        token0Balance = titanxBalance;
        token1Balance = mziBalance;
    }

    // Calculate the maximum usable amounts based on the price ratio
    const maxToken0 = (token1Balance * priceMultiplier) / sqrtPriceX96; // Max token0 needed to match token1 balance
    const maxToken1 = (token0Balance * sqrtPriceX96) / priceMultiplier; // Max token1 needed to match token0 balance

    let amountDesiredToken0: bigint, amountDesiredToken1: bigint;

    if (maxToken0 <= token0Balance) {
        // token1 is the limiting factor
        amountDesiredToken0 = maxToken0; // Use all matching token0
        amountDesiredToken1 = token1Balance; // Use all token1
    } else {
        // token0 is the limiting factor
        amountDesiredToken0 = token0Balance; // Use all token0
        amountDesiredToken1 = maxToken1; // Use matching token1
    }

    // Return the values assigned back to the respective tokens
    return isMziToken0
        ? { amountDesiredMzi: amountDesiredToken0, amountDesiredTitanX: amountDesiredToken1 }
        : { amountDesiredMzi: amountDesiredToken1, amountDesiredTitanX: amountDesiredToken0 };
}
