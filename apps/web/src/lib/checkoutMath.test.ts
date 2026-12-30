import test from 'node:test';
import assert from 'node:assert/strict';
import { computePaymentSummary, resolveCheckoutRate } from './checkoutMath';
import { buildWhatsAppReceiptText, normalizePhoneForWhatsApp } from './whatsappReceipt';
import type { SaleDocType } from '../db/schemas/sale.schema';

test('resolveCheckoutRate uses EUR/USDT when positive and falls back to USD BCV', () => {
    assert.deepEqual(resolveCheckoutRate('USD', 60, 65, 72), { rate: 60, label: 'Dólar BCV' });
    assert.deepEqual(resolveCheckoutRate('EUR', 60, 65, 72), { rate: 65, label: 'Euro BCV' });
    assert.deepEqual(resolveCheckoutRate('USDT', 60, 65, 72), { rate: 72, label: 'USDT Binance' });
    assert.deepEqual(resolveCheckoutRate('EUR', 60, 0, undefined), { rate: 60, label: 'Euro BCV' });
    assert.deepEqual(resolveCheckoutRate('USDT', 60, undefined, -5), { rate: 60, label: 'USDT Binance' });
});

test('computePaymentSummary handles split payments (USD + Bs) accurately without losing Bs remainder', () => {
    const rate = 60;
    const totalUsd = 5.25; // $5 en divisa + Bs. 15 ($0.25) en punto
    const summary = computePaymentSummary(
        totalUsd,
        [
            { amountUsd: 5.0 },
            { amountUsd: 15 / rate },
        ],
        rate,
    );

    assert.equal(summary.isCovered, true);
    assert.equal(Number(summary.totalPaidUsd.toFixed(2)), 5.25);
    assert.equal(Number(summary.totalPaidBs.toFixed(2)), 315.0);
    assert.equal(Number(summary.remainingUsd.toFixed(4)), 0);
    assert.equal(Number(summary.changeUsd.toFixed(4)), 0);
});

test('computePaymentSummary flags uncovered totals and computes cross-currency change', () => {
    const partial = computePaymentSummary(10, [{ amountUsd: 4 }], 60);
    assert.equal(partial.isCovered, false);
    assert.equal(partial.remainingUsd, 6);
    assert.equal(partial.remainingBs, 360);

    const overpaid = computePaymentSummary(10, [{ amountUsd: 12 }], 60);
    assert.equal(overpaid.isCovered, true);
    assert.equal(overpaid.changeUsd, 2);
    assert.equal(overpaid.changeBs, 120);
});

test('normalizePhoneForWhatsApp normalizes Venezuelan mobile prefixes', () => {
    assert.equal(normalizePhoneForWhatsApp('0412-1234567'), '584121234567');
    assert.equal(normalizePhoneForWhatsApp('4141234567'), '584141234567');
    assert.equal(normalizePhoneForWhatsApp('+58 424 5556677'), '584245556677');
    assert.equal(normalizePhoneForWhatsApp(''), '');
});

test('buildWhatsAppReceiptText formats selected rate label and Bs total cleanly', () => {
    const sale: SaleDocType = {
        id: 'sale-12345678',
        storeId: 'store-1',
        invoiceNumber: '00042',
        saleTime: Date.UTC(2026, 11, 30, 16, 0, 0),
        employeeId: 'user-1',
        terminalId: 'CAJA_01',
        subtotal: 10,
        taxPercent: 0,
        taxAmount: 0,
        total: 10,
        paymentMethod: 'MIXTO',
        exchangeRate: 72.5,
        rateLabel: 'USDT Binance',
        items: [
            {
                id: 'line-1',
                line: 1,
                description: 'Harina PAN',
                quantityPurchased: 2,
                itemCostPrice: 3,
                itemUnitPrice: 5,
                discountPercent: 0,
                itemId: 'item-1',
            },
        ],
        updatedAt: Date.UTC(2026, 11, 30, 16, 0, 0),
    };

    const text = buildWhatsAppReceiptText(sale, 'Bodega Central', 60, 'María');
    assert.match(text, /BODEGA CENTRAL/);
    assert.match(text, /Ticket:\* #00042/);
    assert.match(text, /TOTAL USD: \$10\.00/);
    assert.match(text, /TOTAL Bs\.: Bs\. 725\.00/);
    assert.match(text, /Tasa USDT Binance: 72\.50/);
});
