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

export function createRandomTierArray(size: number) {
    return Array.from({ length: size }, () => Math.floor(Math.random() * 8) + 1);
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
