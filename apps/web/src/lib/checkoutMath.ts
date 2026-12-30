import type { ArrayPayment } from '../db/schemas/sale.schema';

export type CheckoutRateType = 'USD' | 'EUR' | 'USDT';

export interface ResolvedRate {
    rate: number;
    label: string;
}

export interface PaymentSummary {
    totalBs: number;
    totalPaidUsd: number;
    totalPaidBs: number;
    remainingUsd: number;
    remainingBs: number;
    changeUsd: number;
    changeBs: number;
    isCovered: boolean;
}

/**
 * Resolves the active checkout exchange rate and its display label,
 * falling back to the primary USD BCV rate when EUR/USDT is missing or invalid.
 */
export function resolveCheckoutRate(
    rateType: CheckoutRateType,
    usdRate: number,
    eurRate?: number,
    usdtRate?: number,
): ResolvedRate {
    const safeUsd = usdRate > 0 ? usdRate : 1;
    const safeEur = eurRate && eurRate > 0 ? eurRate : safeUsd;
    const safeUsdt = usdtRate && usdtRate > 0 ? usdtRate : safeUsd;

    if (rateType === 'EUR') {
        return { rate: safeEur, label: 'Euro BCV' };
    }
    if (rateType === 'USDT') {
        return { rate: safeUsdt, label: 'USDT Binance' };
    }
    return { rate: safeUsd, label: 'Dólar BCV' };
}

/**
 * Computes totals, paid sums, remaining balance, and change in both USD and Bs
 * using a 1-cent tolerance for floating-point rounding across currencies.
 */
export function computePaymentSummary(
    totalUsd: number,
    payments: Pick<ArrayPayment, 'amountUsd'>[],
    activeRate: number,
): PaymentSummary {
    const safeRate = activeRate > 0 ? activeRate : 1;
    const totalPaidUsd = payments.reduce((acc, p) => acc + p.amountUsd, 0);
    const remainingUsd = Math.max(0, totalUsd - totalPaidUsd);
    const changeUsd = Math.max(0, totalPaidUsd - totalUsd);

    return {
        totalBs: totalUsd * safeRate,
        totalPaidUsd,
        totalPaidBs: totalPaidUsd * safeRate,
        remainingUsd,
        remainingBs: remainingUsd * safeRate,
        changeUsd,
        changeBs: changeUsd * safeRate,
        isCovered: totalPaidUsd >= totalUsd - 0.01,
    };
}
