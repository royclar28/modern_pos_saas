import React, { useState, useEffect, useRef } from 'react';
import { PaymentMethod, ChangeMethod, ArrayPayment } from '../db/schemas/sale.schema';
import { CustomerDocType } from '../db/schemas/customer.schema';
import { getOutboxDB } from '../db/outbox';
import { enqueueSyncEvent, generateId } from '../db/enqueueSyncEvent';
import { SyncEntityType, SyncAction } from '../db/outbox.types';
import { useAuth } from '../contexts/AuthProvider';

export type CheckoutRateType = 'USD' | 'EUR' | 'USDT';

export interface PaymentData {
    paymentMethod: PaymentMethod | 'MIXTO';
    reference?: string;
    amountReceived?: number;
    changeAmount?: number;
    changeBs?: number;
    changeMethod?: ChangeMethod;
    exchangeRate?: number;
    rateLabel?: string;
    customerId?: string;
    payments?: ArrayPayment[];
}

interface CheckoutModalProps {
    isOpen: boolean;
    total: number;
    exchangeRate: number;
    exchangeRateEur?: number;
    exchangeRateUsdt?: number;
    onClose: () => void;
    onConfirm: (paymentData: PaymentData) => void;
    isProcessing?: boolean;
    enableCreditSales?: boolean;
}

const BASE_TABS: { key: PaymentMethod; label: string; icon: string }[] = [
    { key: 'DIVISA',      label: 'Divisa $',     icon: '💵' },
    { key: 'EFECTIVO_BS', label: 'Efectivo Bs.', icon: '💰' },
    { key: 'PAGO_MOVIL',  label: 'Pago Móvil',   icon: '📱' },
    { key: 'PUNTO',       label: 'Punto',         icon: '💳' },
];

const FIADO_TAB = { key: 'FIADO' as PaymentMethod, label: 'Crédito', icon: '📒' };

const CHANGE_OPTIONS: { key: ChangeMethod; label: string }[] = [
    { key: 'DIVISA',      label: 'Divisa (Efectivo $)' },
    { key: 'EFECTIVO_BS', label: 'Efectivo Bs.' },
    { key: 'PAGO_MOVIL',  label: 'Pago Móvil' },
];

const QuickCustomerForm: React.FC<{
    onCreated: (customer: CustomerDocType) => void;
    onCancel: () => void;
    tenantId: string;
}> = ({ onCreated, onCancel, tenantId }) => {
    const [firstName, setFirstName] = useState('');
    const [lastName, setLastName] = useState('');
    const [phone, setPhone] = useState('');
    const firstRef = useRef<HTMLInputElement>(null);

    useEffect(() => { firstRef.current?.focus(); }, []);

    const isValid = firstName.trim() && lastName.trim() && phone.trim();

    const handleSubmit = async () => {
        if (!isValid) return;
        const id = `cust_${generateId()}`;
        const now = Date.now();
        const newCustomer: CustomerDocType = {
            id,
            storeId: tenantId,
            firstName: firstName.trim(),
            lastName: lastName.trim(),
            phone: phone.trim(),
            taxable: true,
            updatedAt: now,
            isDeleted: false,
        };
        await enqueueSyncEvent({
            entity_type: SyncEntityType.CUSTOMER,
            action: SyncAction.CREATE,
            payload: {
                id,
                firstName: newCustomer.firstName,
                lastName: newCustomer.lastName,
                phone: newCustomer.phone,
                taxable: true,
            },
            tenant_id: tenantId,
            localTable: 'customers',
            localRecord: newCustomer,
        });
        onCreated(newCustomer);
    };

    const inputCls = 'w-full px-3 py-2.5 bg-white dark:bg-slate-900 text-slate-900 dark:text-white border-2 border-slate-200 dark:border-slate-700 rounded-xl text-sm font-medium focus:border-violet-500 focus:ring-2 focus:ring-violet-200 dark:focus:ring-violet-900 transition-all';

    return (
        <div className="bg-violet-50 dark:bg-violet-950/30 border-2 border-violet-200 dark:border-violet-800/60 rounded-2xl p-4 space-y-3 animate-in slide-in-from-top-2 duration-200">
            <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-violet-800 dark:text-violet-300 flex items-center gap-1.5">
                    <span className="text-base">👤</span> Nuevo Cliente
                </h3>
                <button onClick={onCancel} className="text-slate-400 hover:text-red-500 text-lg leading-none transition-colors">×</button>
            </div>

            <div className="grid grid-cols-2 gap-2">
                <div>
                    <label className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-0.5 block">Nombre *</label>
                    <input ref={firstRef} type="text" value={firstName} onChange={e => setFirstName(e.target.value)} placeholder="Juan" className={inputCls} />
                </div>
                <div>
                    <label className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-0.5 block">Apellido *</label>
                    <input type="text" value={lastName} onChange={e => setLastName(e.target.value)} placeholder="Pérez" className={inputCls} />
                </div>
            </div>

            <div>
                <label className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-0.5 block">Teléfono (vital para cobranza)</label>
                <input type="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="0414-1234567" className={inputCls} onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }} />
            </div>

            <button onClick={handleSubmit} disabled={!isValid} className={`w-full py-2.5 rounded-xl font-bold text-sm transition-all active:scale-95 ${ isValid ? 'bg-violet-600 text-white hover:bg-violet-700 shadow-md shadow-violet-200 dark:shadow-none' : 'bg-slate-200 dark:bg-slate-700 text-slate-400 cursor-not-allowed'}`}>
                ✅ Guardar Cliente
            </button>
        </div>
    );
};

export const CheckoutModal: React.FC<CheckoutModalProps> = ({
    isOpen,
    total,
    exchangeRate,
    exchangeRateEur,
    exchangeRateUsdt,
    onClose,
    onConfirm,
    isProcessing = false,
    enableCreditSales = false
}) => {
    const { user } = useAuth();
    const tenantId = user?.storeId || 'default-store';
    
    // Arrays of partial payments
    const [payments, setPayments] = useState<ArrayPayment[]>([]);

    const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('PUNTO');
    const [amountReceived, setAmountReceived] = useState<string>('');
    const [reference, setReference] = useState<string>('');
    const [changeMethod, setChangeMethod] = useState<ChangeMethod>('DIVISA');
    const [rateType, setRateType] = useState<CheckoutRateType>('USD');
    const [showRateSelector, setShowRateSelector] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    // Fiado state
    const [customerSearch, setCustomerSearch] = useState('');
    const [customers, setCustomers] = useState<CustomerDocType[]>([]);
    const [selectedCustomer, setSelectedCustomer] = useState<CustomerDocType | null>(null);
    const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
    const customerSearchRef = useRef<HTMLInputElement>(null);

    const PAYMENT_TABS = enableCreditSales ? [...BASE_TABS, FIADO_TAB] : BASE_TABS;

    // ── Customer assignment (opcional para no-FIADO) ──────────
    const [showCustomerPicker, setShowCustomerPicker] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setPayments([]);
            setPaymentMethod('PUNTO');
            setAmountReceived('');
            setReference('');
            setChangeMethod('DIVISA');
            setRateType('USD');
            setShowRateSelector(false);
            setCustomerSearch('');
            setSelectedCustomer(null);
            setShowNewCustomerForm(false);
            setTimeout(() => inputRef.current?.focus(), 100);
        }
    }, [isOpen]);

    useEffect(() => {
        if (isOpen) {
            if (paymentMethod === 'FIADO') {
                setTimeout(() => customerSearchRef.current?.focus(), 50);
            } else {
                setTimeout(() => inputRef.current?.focus(), 50);
            }
        }
    }, [paymentMethod, isOpen]);

    useEffect(() => {
        if (paymentMethod !== 'FIADO') return;
        const search = async () => {
            const db = getOutboxDB();
            const allCustomers = await db.customers.toArray();
            const q = customerSearch.toLowerCase().trim();
            if (!q) {
                setCustomers(allCustomers);
            } else {
                setCustomers(
                    allCustomers.filter(c =>
                        c.firstName.toLowerCase().includes(q) ||
                        c.lastName.toLowerCase().includes(q) ||
                        (c.phone && c.phone.includes(q))
                    )
                );
            }
        };
        search();
    }, [paymentMethod, customerSearch, isOpen]);

    if (!isOpen) return null;

    const eurRate = exchangeRateEur && exchangeRateEur > 0 ? exchangeRateEur : exchangeRate;
    const usdtRate = exchangeRateUsdt && exchangeRateUsdt > 0 ? exchangeRateUsdt : exchangeRate;
    const activeRate = rateType === 'EUR' ? eurRate : rateType === 'USDT' ? usdtRate : exchangeRate;
    const activeRateLabel = rateType === 'EUR' ? 'Euro BCV' : rateType === 'USDT' ? 'USDT Binance' : 'Dólar BCV';

    const isSplitPayment = payments.length > 0;
    const totalBs = total * activeRate;
    const totalPaidUsd = payments.reduce((acc, p) => acc + p.amountUsd, 0);
    const totalPaidBs = totalPaidUsd * activeRate;

    const remainingUsd = Math.max(0, total - totalPaidUsd);
    const remainingBs = remainingUsd * activeRate;

    const changeUsd = Math.max(0, totalPaidUsd - total);
    const changeBsCalc = Math.max(0, changeUsd * activeRate);

    const handleSelectRateType = (nextType: CheckoutRateType) => {
        const nextRate = nextType === 'EUR' ? eurRate : nextType === 'USDT' ? usdtRate : exchangeRate;
        const parsedInput = parseFloat(amountReceived);
        const isBsMethod = paymentMethod === 'EFECTIVO_BS' || paymentMethod === 'PAGO_MOVIL' || paymentMethod === 'PUNTO';

        if (isBsMethod && !isNaN(parsedInput) && Math.abs(parsedInput - remainingBs) < 0.05) {
            setAmountReceived((remainingUsd * nextRate).toFixed(2));
        }

        setRateType(nextType);
    };

    const isFiado = paymentMethod === 'FIADO';
    
    // Check if total is covered
    const isReadyToProcess = isFiado ? (selectedCustomer !== null) : (totalPaidUsd >= (total - 0.01));

    const addPayment = (method: PaymentMethod, amtUsd: number, ref?: string) => {
        if (amtUsd <= 0) return;
        setPayments(prev => [...prev, {
            method,
            amountUsd: amtUsd,
            amountBs: amtUsd * activeRate,
            reference: ref
        }]);
        setAmountReceived('');
        setReference('');
        inputRef.current?.focus();
    };

    const handleAddPaymentClick = () => {
        const val = parseFloat(amountReceived) || 0;
        if (val <= 0) return;

        if (paymentMethod === 'DIVISA') {
            addPayment('DIVISA', val);
        } else if (paymentMethod === 'EFECTIVO_BS') {
            addPayment('EFECTIVO_BS', val / activeRate);
        } else if (paymentMethod === 'PAGO_MOVIL' || paymentMethod === 'PUNTO') {
            if (paymentMethod === 'PAGO_MOVIL' && !reference.trim()) {
                alert('Referencia es requerida para Pago Móvil');
                return;
            }
            addPayment(paymentMethod, val / activeRate, reference);
        }
    };

    const removePayment = (index: number) => {
        setPayments(prev => prev.filter((_, i) => i !== index));
    };

    const handleConfirm = () => {
        if (isProcessing) return;

        if (isFiado) {
            if (!selectedCustomer) return;
            onConfirm({
                paymentMethod: 'FIADO',
                customerId: selectedCustomer.id,
                amountReceived: 0,
                changeAmount: 0,
                changeBs: 0,
                exchangeRate: activeRate,
                rateLabel: activeRateLabel,
            });
            return;
        }

        // Si el usuario tiene pagos acumulados o ha ingresado un monto que cubre el restante:
        let finalPayments = [...payments];
        const currentInputVal = parseFloat(amountReceived) || 0;

        if (currentInputVal > 0 && remainingUsd > 0.001) {
            let amtUsd = paymentMethod === 'DIVISA' ? currentInputVal : currentInputVal / activeRate;
            if (amtUsd > 0) {
                finalPayments.push({
                    method: paymentMethod,
                    amountUsd: amtUsd,
                    amountBs: amtUsd * activeRate,
                    reference: reference || undefined,
                });
            }
        }

        const effectivePaidUsd = finalPayments.reduce((acc, p) => acc + p.amountUsd, 0);

        // Caso 1: Pagos parciales o divididos
        if (finalPayments.length > 0) {
            if (effectivePaidUsd < (total - 0.01)) {
                alert(`Falta por cubrir: $${Math.max(0, total - effectivePaidUsd).toFixed(2)} (Bs. ${(Math.max(0, total - effectivePaidUsd) * activeRate).toFixed(2)})`);
                return;
            }

            const effectiveChangeUsd = Math.max(0, effectivePaidUsd - total);
            const effectiveChangeBs = effectiveChangeUsd * activeRate;

            const payload: PaymentData = {
                paymentMethod: finalPayments.length === 1 ? finalPayments[0].method : 'MIXTO',
                customerId: selectedCustomer?.id,
                payments: finalPayments,
                amountReceived: parseFloat(effectivePaidUsd.toFixed(2)),
                changeAmount: parseFloat(effectiveChangeUsd.toFixed(2)),
                changeBs: parseFloat(effectiveChangeBs.toFixed(2)),
                changeMethod: effectiveChangeUsd > 0.01 ? changeMethod : undefined,
                exchangeRate: activeRate,
                rateLabel: activeRateLabel,
            };

            if (finalPayments.length === 1 && finalPayments[0].reference) {
                payload.reference = finalPayments[0].reference;
            }

            onConfirm(payload);
            return;
        }

        // Caso 2: Venta directa normal en 1 solo método
        if (paymentMethod === 'PAGO_MOVIL' && !reference.trim()) {
            alert('Referencia es requerida para Pago Móvil');
            return;
        }

        const payload: PaymentData = {
            paymentMethod: paymentMethod,
            customerId: selectedCustomer?.id,
            payments: [{
                method: paymentMethod,
                amountUsd: total,
                amountBs: total * activeRate,
                reference: reference || undefined
            }],
            amountReceived: parseFloat(total.toFixed(2)),
            changeAmount: 0,
            changeBs: 0,
            exchangeRate: activeRate,
            rateLabel: activeRateLabel,
        };
        if (reference) payload.reference = reference;
        onConfirm(payload);
    };

    const tabCols = enableCreditSales ? 'grid-cols-5' : 'grid-cols-4';

    return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[60] p-4">
            <div className="bg-white dark:bg-slate-800 border border-transparent dark:border-slate-700 rounded-3xl shadow-2xl w-full max-w-4xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col md:flex-row max-h-[95vh]">
                
                {/* ── LEFT PANE (Payment Calculator & List) ── */}
                <div className="w-full md:w-1/2 bg-slate-50 dark:bg-slate-900 p-6 flex flex-col border-b md:border-b-0 md:border-r border-slate-200 dark:border-slate-700">
                    <div className="mb-5">
                        <h2 className="text-xl font-black text-slate-800 dark:text-white tracking-tight flex justify-between items-center gap-2">
                            <span>💳 Resumen de Cobro</span>
                            <span className={`text-xs font-bold px-2.5 py-1 rounded-lg ${
                                rateType === 'EUR'
                                    ? 'bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-200'
                                    : rateType === 'USDT'
                                    ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200'
                                    : 'text-slate-600 dark:text-slate-300 bg-slate-200 dark:bg-slate-800'
                            }`}>
                                {activeRateLabel}: Bs. {activeRate.toFixed(2)}
                            </span>
                        </h2>

                        <div className="mt-2.5">
                            <button
                                type="button"
                                onClick={() => setShowRateSelector(prev => !prev)}
                                className="text-xs font-bold text-violet-600 dark:text-violet-400 hover:text-violet-700 dark:hover:text-violet-300 flex items-center gap-1.5 transition-colors cursor-pointer"
                            >
                                <span>💱</span>
                                <span>{showRateSelector ? 'Ocultar otras tasas' : 'Cobrar con otra tasa (Euro / USDT)'}</span>
                            </button>

                            {(showRateSelector || rateType !== 'USD') && (
                                <div className="grid grid-cols-3 gap-1.5 mt-2 p-1.5 bg-white dark:bg-slate-800 rounded-xl border border-slate-200 dark:border-slate-700 shadow-sm">
                                    {[
                                        { key: 'USD' as CheckoutRateType, flag: '🇺🇸', label: 'Dólar BCV', val: exchangeRate },
                                        { key: 'EUR' as CheckoutRateType, flag: '🇪🇺', label: 'Euro BCV', val: eurRate },
                                        { key: 'USDT' as CheckoutRateType, flag: '🪙', label: 'USDT Binance', val: usdtRate },
                                    ].map(opt => (
                                        <button
                                            key={opt.key}
                                            type="button"
                                            onClick={() => handleSelectRateType(opt.key)}
                                            className={`py-2 px-1.5 rounded-lg text-center transition-all border ${
                                                rateType === opt.key
                                                    ? 'bg-violet-600 text-white border-violet-600 shadow-sm'
                                                    : 'bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-transparent hover:border-slate-300 dark:hover:border-slate-600'
                                            }`}
                                        >
                                            <div className="text-[11px] font-black leading-tight">{opt.flag} {opt.label}</div>
                                            <div className={`text-[10px] font-bold mt-0.5 ${rateType === opt.key ? 'text-violet-100' : 'text-slate-400'}`}>
                                                Bs. {opt.val.toFixed(2)}
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="space-y-4">
                        <div className="flex justify-between items-end border-b border-slate-200 dark:border-slate-700 pb-3">
                            <span className="text-sm font-bold text-slate-500 dark:text-slate-400 uppercase mt-2">Total a Pagar</span>
                            <div className="text-right flex flex-col items-end">
                                <input type="text" readOnly disabled value={`$${total.toFixed(2)}`} className="text-3xl font-black text-slate-800 dark:text-white text-right bg-transparent border-none focus:ring-0 w-32 cursor-not-allowed" />
                                <p className="text-sm font-bold text-slate-500 dark:text-slate-400">Bs. {totalBs.toFixed(2)}</p>
                            </div>
                        </div>

                        {isSplitPayment && (
                            <>
                                <div className="flex justify-between items-end border-b border-slate-200 dark:border-slate-700 pb-3 mt-3">
                                    <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400 uppercase">Total Pagado</span>
                                    <div className="text-right">
                                        <span className="text-2xl font-black text-emerald-600 dark:text-emerald-400">${totalPaidUsd.toFixed(2)}</span>
                                        <p className="text-sm font-bold text-emerald-500">Bs. {totalPaidBs.toFixed(2)}</p>
                                    </div>
                                </div>

                                {remainingUsd > 0 ? (
                                    <div className="flex justify-between items-end bg-red-50 dark:bg-red-950/30 p-3 rounded-xl border border-red-200 dark:border-red-800/50 mt-3">
                                        <span className="text-sm font-bold text-red-600 dark:text-red-400 uppercase">Falta por Cobrar</span>
                                        <div className="text-right">
                                            <span className="text-2xl font-black text-red-600 dark:text-red-400">${remainingUsd.toFixed(2)}</span>
                                            <p className="text-sm font-bold text-red-500">Bs. {remainingBs.toFixed(2)}</p>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="flex justify-between items-end bg-amber-50 dark:bg-amber-950/30 p-3 rounded-xl border border-amber-200 dark:border-amber-800/50 mt-3">
                                        <span className="text-sm font-bold text-amber-600 dark:text-amber-400 uppercase">Vuelto a Entregar</span>
                                        <div className="text-right">
                                            <span className="text-2xl font-black text-amber-600 dark:text-amber-400">${changeUsd.toFixed(2)}</span>
                                            <p className="text-sm font-bold text-amber-500">Bs. {changeBsCalc.toFixed(2)}</p>
                                        </div>
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* Vuelto Options */}
                    {isSplitPayment && changeUsd > 0.01 && !isFiado && (
                        <div className="mt-4 animate-in slide-in-from-top-2">
                            <p className="text-xs font-bold text-amber-800 dark:text-amber-300 mb-2">Dar vuelto en:</p>
                            <div className="grid grid-cols-3 gap-2">
                                {CHANGE_OPTIONS.map(opt => (
                                    <button
                                        key={opt.key}
                                        onClick={() => setChangeMethod(opt.key)}
                                        className={`py-2 px-1 rounded-xl text-[10px] sm:text-xs font-bold text-center transition-all border-2 ${
                                            changeMethod === opt.key
                                                ? 'bg-amber-100 dark:bg-amber-900/40 border-amber-400 text-amber-800 dark:text-amber-200 shadow-sm'
                                                : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-300 hover:border-amber-300'
                                        }`}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Array of Payments Added */}
                    {isSplitPayment && payments.length > 0 && (
                        <div className="mt-6 flex-1 overflow-y-auto scroller">
                            <h3 className="text-xs font-bold text-slate-400 uppercase mb-2">Pagos Añadidos</h3>
                            <div className="space-y-2">
                                {payments.map((p, i) => (
                                    <div key={i} className="flex justify-between items-center bg-white dark:bg-slate-800 p-3 rounded-xl border border-slate-200 dark:border-slate-700">
                                        <div>
                                            <p className="text-sm font-bold text-slate-700 dark:text-slate-200">{p.method.replace('_', ' ')}</p>
                                            {p.reference && <p className="text-xs text-slate-400 font-mono">Ref: {p.reference}</p>}
                                        </div>
                                        <div className="flex items-center gap-3">
                                            <div className="text-right">
                                                <p className="font-black text-emerald-600 dark:text-emerald-400 text-sm">${p.amountUsd.toFixed(2)}</p>
                                                <p className="text-xs text-slate-400 font-bold">Bs. {p.amountBs.toFixed(2)}</p>
                                            </div>
                                            <button onClick={() => removePayment(i)} className="text-red-400 hover:text-red-600 font-bold p-1">✕</button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Left Pane Actions */}
                    <div className="mt-auto pt-6 flex gap-3">
                        <button
                            onClick={onClose}
                            className="flex-1 py-3.5 bg-white dark:bg-slate-800 border-2 border-slate-200 dark:border-slate-700 rounded-2xl font-bold text-sm text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700 transition-all shadow-sm"
                        >Cancelar [Esc]</button>
                        <button
                            onClick={handleConfirm}
                            disabled={(isSplitPayment && !isReadyToProcess) || isProcessing || (isFiado && !selectedCustomer)}
                            className={`flex-[1.5] py-3.5 rounded-2xl font-black text-sm transition-all shadow-lg flex items-center justify-center gap-2 ${
                                ((!isSplitPayment && (!isFiado || selectedCustomer)) || (isSplitPayment && isReadyToProcess)) && !isProcessing
                                    ? isFiado
                                        ? 'bg-amber-500 text-white hover:bg-amber-600 shadow-amber-200 dark:shadow-none border-2 border-amber-600'
                                        : 'bg-violet-600 text-white hover:bg-violet-700 shadow-violet-200 dark:shadow-none border-2 border-violet-700'
                                    : 'bg-slate-200 dark:bg-slate-800 text-slate-400 dark:text-slate-500 shadow-none border-2 border-slate-200 dark:border-slate-700 cursor-not-allowed'
                            }`}
                        >
                            {isProcessing ? 'Procesando...' : isFiado ? '📒 Procesar Crédito' : '✅ Vender'}
                        </button>
                    </div>
                </div>

                {/* ── RIGHT PANE (Add Payment Methods) ── */}
                <div className="w-full md:w-1/2 p-6 flex flex-col bg-white dark:bg-slate-800 overflow-y-auto scroller">
                    
                    <div className={`grid ${tabCols} gap-1.5 bg-slate-100 dark:bg-slate-900 p-1.5 rounded-2xl mb-6 shrink-0`}>
                        {PAYMENT_TABS.map(tab => (
                            <button
                                key={tab.key}
                                onClick={() => {
                                    setPaymentMethod(tab.key);
                                    setAmountReceived('');
                                    setReference('');
                                    if (tab.key === 'DIVISA') setAmountReceived(remainingUsd > 0 ? remainingUsd.toFixed(2) : '');
                                    if (tab.key === 'EFECTIVO_BS' || tab.key === 'PAGO_MOVIL' || tab.key === 'PUNTO') {
                                        setAmountReceived(remainingBs > 0 ? remainingBs.toFixed(2) : '');
                                    }
                                }}
                                className={`py-2 px-1 rounded-xl text-center transition-all font-bold text-[10px] sm:text-xs leading-tight ${
                                    paymentMethod === tab.key
                                        ? tab.key === 'FIADO'
                                            ? 'bg-white dark:bg-slate-700 text-amber-700 dark:text-amber-300 shadow-md scale-[1.02]'
                                            : 'bg-white dark:bg-slate-700 text-violet-700 dark:text-violet-300 shadow-md scale-[1.02]'
                                        : 'text-slate-500 dark:text-slate-400 hover:bg-white/50 dark:hover:bg-slate-800'
                                }`}
                            >
                                <span className="text-lg block mb-0.5">{tab.icon}</span>
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    {/* ── Customer picker (opcional para cualquier método) ── */}
                    {!isFiado && !selectedCustomer && (
                        <div className="mb-4">
                            {!showCustomerPicker ? (
                                <button
                                    onClick={() => setShowCustomerPicker(true)}
                                    className="w-full py-2 text-xs font-bold text-slate-400 hover:text-violet-600 dark:hover:text-violet-400 transition-colors flex items-center justify-center gap-1"
                                >👤 Asignar cliente (opcional)</button>
                            ) : (
                                <div className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl p-3 space-y-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Buscar Cliente</span>
                                        <button onClick={() => setShowCustomerPicker(false)} className="text-slate-400 hover:text-red-500 text-sm">×</button>
                                    </div>
                                    <input
                                        type="text"
                                        value={customerSearch}
                                        onChange={e => setCustomerSearch(e.target.value)}
                                        className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 rounded-lg"
                                        placeholder="Nombre o teléfono..."
                                        autoFocus
                                    />
                                    <div className="max-h-32 overflow-y-auto space-y-1">
                                        {customers.map(cust => (
                                            <button
                                                key={cust.id}
                                                onClick={() => { setSelectedCustomer(cust); setShowCustomerPicker(false); }}
                                                className="w-full text-left px-3 py-2 rounded-lg hover:bg-violet-50 dark:hover:bg-violet-900/30 text-sm font-medium text-slate-700 dark:text-slate-200"
                                            >{cust.firstName} {cust.lastName} {cust.phone && <span className="text-slate-400 text-xs">📞 {cust.phone}</span>}</button>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}
                    {selectedCustomer && !isFiado && (
                        <div className="mb-4 bg-violet-50 dark:bg-violet-950/30 border border-violet-200 dark:border-violet-800/50 rounded-xl p-3 flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <span className="text-sm">👤</span>
                                <span className="text-sm font-bold text-violet-700 dark:text-violet-300">{selectedCustomer.firstName} {selectedCustomer.lastName}</span>
                            </div>
                            <button onClick={() => setSelectedCustomer(null)} className="text-xs text-violet-500 dark:text-violet-400 hover:text-red-500">Quitar</button>
                        </div>
                    )}

                    {!isFiado && (
                        <div className="flex-1 flex flex-col">
                            {(paymentMethod === 'PAGO_MOVIL' || paymentMethod === 'PUNTO') && (
                                <div className="mb-4">
                                    <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-2 block">
                                        {paymentMethod === 'PUNTO' ? 'Referencia o Lote (Opcional)' : 'Referencia o Teléfono (Opcional)'}
                                    </label>
                                    <input
                                        type="text"
                                        value={reference}
                                        onChange={(e) => setReference(e.target.value)}
                                        className="w-full px-4 py-3 text-lg font-bold bg-white dark:bg-slate-900 text-slate-900 dark:text-white border-2 border-slate-200 dark:border-slate-700 rounded-xl focus:border-violet-500 focus:ring-2 focus:ring-violet-200 dark:focus:ring-violet-900 transition-all font-mono tracking-wider"
                                        placeholder={paymentMethod === 'PUNTO' ? 'Ej: Lote 001 / Ref. 1234' : 'Ej: 0424XXXXXXXX'}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') handleConfirm();
                                        }}
                                    />
                                </div>
                            )}

                            <div className="mb-4">
                                <div className="flex justify-between items-center mb-2">
                                    <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider block">
                                        {paymentMethod === 'DIVISA'
                                            ? 'Monto Recibido ($)'
                                            : paymentMethod === 'EFECTIVO_BS'
                                            ? 'Monto Recibido (Bs.)'
                                            : 'Monto a Cobrar (Bs.)'}
                                    </label>
                                    {remainingUsd > 0 && payments.length > 0 && (
                                        <span className="text-xs font-bold text-amber-600 dark:text-amber-400">
                                            Resta: {paymentMethod === 'DIVISA' ? `$${remainingUsd.toFixed(2)}` : `Bs. ${remainingBs.toFixed(2)}`}
                                        </span>
                                    )}
                                </div>
                                <div className="relative">
                                    <span className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 font-black text-2xl">
                                        {paymentMethod === 'DIVISA' ? '$' : 'Bs.'}
                                    </span>
                                    <input
                                        ref={inputRef}
                                        type="number"
                                        step="any"
                                        value={amountReceived}
                                        onChange={(e) => setAmountReceived(e.target.value)}
                                        className="w-full pl-14 pr-4 py-4 text-3xl font-black bg-white dark:bg-slate-900 text-slate-900 dark:text-white border-2 border-slate-200 dark:border-slate-700 rounded-2xl focus:border-violet-500 focus:ring-2 focus:ring-violet-200 dark:focus:ring-violet-900 transition-all"
                                        placeholder={paymentMethod === 'DIVISA' ? remainingUsd.toFixed(2) : remainingBs.toFixed(2)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') handleConfirm();
                                        }}
                                    />
                                </div>
                            </div>

                            {/* Quick Action Buttons for Divisa or Bs depending on tab */}
                            {(paymentMethod === 'DIVISA' || paymentMethod === 'EFECTIVO_BS') && (
                                <div className="grid grid-cols-4 gap-2 mb-4">
                                    {paymentMethod === 'DIVISA' ? (
                                        [1, 5, 10, 20].map(amt => (
                                            <button key={amt} onClick={() => setAmountReceived(amt.toString())} className="py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-200 hover:bg-violet-50 dark:hover:bg-violet-900/30 hover:border-violet-200 dark:hover:border-violet-700 hover:text-violet-600 dark:hover:text-violet-300 transition-all active:scale-95 bg-slate-50 dark:bg-slate-900 shadow-sm">${amt}</button>
                                        ))
                                    ) : (
                                        [50, 100, 200, 500].map(amt => (
                                            <button key={amt} onClick={() => setAmountReceived(amt.toString())} className="py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 font-bold text-slate-600 dark:text-slate-200 hover:bg-violet-50 dark:hover:bg-violet-900/30 hover:border-violet-200 dark:hover:border-violet-700 hover:text-violet-600 dark:hover:text-violet-300 transition-all active:scale-95 bg-slate-50 dark:bg-slate-900 shadow-sm">Bs.{amt}</button>
                                        ))
                                    )}
                                </div>
                            )}

                            <div className="flex gap-2 mb-4">
                                <button
                                    type="button"
                                    onClick={handleAddPaymentClick}
                                    disabled={!amountReceived || parseFloat(amountReceived) <= 0}
                                    className="flex-1 py-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-800 dark:text-white font-bold rounded-xl transition-all shadow-sm active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed text-xs sm:text-sm flex items-center justify-center gap-1.5"
                                >
                                    <span>➕</span>
                                    <span>Añadir Pago Parcial</span>
                                </button>
                                {remainingUsd > 0 && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setAmountReceived(paymentMethod === 'DIVISA' ? remainingUsd.toFixed(2) : remainingBs.toFixed(2));
                                        }}
                                        className="px-3 py-3 bg-indigo-50 hover:bg-indigo-100 dark:bg-indigo-950/40 dark:hover:bg-indigo-900/40 text-indigo-600 dark:text-indigo-300 font-bold text-xs rounded-xl transition-all"
                                        title="Llenar con lo que falta"
                                    >
                                        Monto Exacto
                                    </button>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Fiado Section */}
                    {isFiado && (
                        <div className="flex-1 animate-in slide-in-from-right-2 duration-300">
                           {showNewCustomerForm ? (
                                <QuickCustomerForm
                                    tenantId={tenantId}
                                    onCreated={(newCust) => {
                                        setSelectedCustomer(newCust);
                                        setShowNewCustomerForm(false);
                                        setCustomerSearch('');
                                    }}
                                    onCancel={() => setShowNewCustomerForm(false)}
                                />
                            ) : (
                                <>
                                    {selectedCustomer ? (
                                        <div className="bg-emerald-50 dark:bg-emerald-950/30 border-2 border-emerald-200 dark:border-emerald-800/50 rounded-2xl p-4 flex items-center justify-between">
                                            <div className="flex items-center gap-3">
                                                <div className="w-10 h-10 bg-emerald-600 text-white rounded-full flex items-center justify-center font-black text-sm">
                                                    {selectedCustomer.firstName[0]}{selectedCustomer.lastName[0]}
                                                </div>
                                                <div>
                                                    <p className="font-bold text-emerald-800 dark:text-emerald-200">
                                                        {selectedCustomer.firstName} {selectedCustomer.lastName}
                                                    </p>
                                                    <p className="text-xs text-emerald-600 dark:text-emerald-400">
                                                        📞 {selectedCustomer.phone || 'Sin teléfono'}
                                                    </p>
                                                </div>
                                            </div>
                                            <button
                                                onClick={() => setSelectedCustomer(null)}
                                                className="text-emerald-600 dark:text-emerald-300 hover:text-red-500 text-xs font-bold bg-white dark:bg-slate-800 px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-700 transition-all"
                                            >Cambiar</button>
                                        </div>
                                    ) : (
                                        <>
                                            <div className="mb-4">
                                                <div className="flex justify-between items-center mb-2">
                                                    <label className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">Buscar Cliente</label>
                                                    <button
                                                        onClick={() => setShowNewCustomerForm(true)}
                                                        className="text-xs font-bold text-violet-600 dark:text-violet-400 hover:text-violet-800 transition-colors"
                                                    >+ Nuevo Cliente</button>
                                                </div>
                                                <input
                                                    ref={customerSearchRef}
                                                    type="text"
                                                    value={customerSearch}
                                                    onChange={e => setCustomerSearch(e.target.value)}
                                                    className="w-full px-4 py-3 text-sm font-medium bg-white dark:bg-slate-900 text-slate-900 dark:text-white border-2 border-slate-200 dark:border-slate-700 rounded-xl"
                                                    placeholder="Buscar por nombre o teléfono..."
                                                />
                                            </div>
                                            <div className="max-h-48 overflow-y-auto space-y-2 scroller">
                                                {customers.map(cust => (
                                                    <button
                                                        key={cust.id}
                                                        onClick={() => setSelectedCustomer(cust)}
                                                        className="w-full flex items-center gap-3 p-3 bg-slate-50 dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-amber-950/30 border border-slate-200 dark:border-slate-700 rounded-xl transition-all text-left"
                                                    >
                                                        <div className="w-8 h-8 bg-slate-300 dark:bg-slate-700 text-white rounded-full flex items-center justify-center font-bold text-xs">
                                                            {cust.firstName[0]}{cust.lastName[0]}
                                                        </div>
                                                        <div>
                                                            <p className="font-bold text-slate-700 dark:text-slate-200 text-sm">
                                                                {cust.firstName} {cust.lastName}
                                                            </p>
                                                            <p className="text-[10px] text-slate-400 font-medium">
                                                                📞 {cust.phone || 'Sin teléfono'}
                                                            </p>
                                                        </div>
                                                    </button>
                                                ))}
                                            </div>
                                        </>
                                    )}
                                </>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};
