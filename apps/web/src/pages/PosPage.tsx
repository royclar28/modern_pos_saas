import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { useItems } from '../hooks/useItems';
import { useSync } from '../hooks/useSync';
import { useCart } from '../contexts/CartProvider';
import { useSettingsContext as useSettings } from '../contexts/SettingsProvider';
import { useAuth } from '../contexts/AuthProvider';
import { useHighVisibility } from '../hooks/useHighVisibility';
import { useCashShift } from '../hooks/useCashShift';
import { useFiscalPrinter } from '../hooks/useFiscalPrinter';
import { ItemDocType } from '../db/schemas/item.schema';
import { SaleDocType } from '../db/schemas/sale.schema';
import { NumericKeypad } from '../components/NumericKeypad';
import { PrintLogo } from '../components/PrintLogo';
import { FiscalInvoice } from '../components/FiscalInvoice';
import { Receipt } from '../components/Receipt';
import { CheckoutModal } from '../components/CheckoutModal';
import { PaymentData } from '../components/CheckoutModal';
import { ShiftManagerModal } from '../components/ShiftManagerModal';
import { WeightInputModal } from '../components/WeightInputModal';
import { QuickAmountModal } from '../components/QuickAmountModal';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { getOutboxDB } from '../db/outbox';
import { api } from '../lib/api';
import { openWhatsAppReceipt } from '../lib/whatsappReceipt';
import { getBusinessTypeInfo, seedDemoProductsForTenant } from '../lib/businessTypes';

// ─── Lightweight inline toast (zero deps) ─────────────────────────────────────
const toast = {
    _show(msg: string, bg: string) {
        const el = document.createElement('div');
        el.textContent = msg;
        Object.assign(el.style, {
            position: 'fixed', top: '20px', right: '20px', zIndex: '9999',
            padding: '12px 20px', borderRadius: '12px', color: '#fff',
            background: bg, fontWeight: '700', fontSize: '14px',
            boxShadow: '0 4px 20px rgba(0,0,0,.15)', opacity: '0',
            transition: 'opacity .2s', fontFamily: 'system-ui, sans-serif',
        });
        document.body.appendChild(el);
        requestAnimationFrame(() => (el.style.opacity = '1'));
        setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 3000);
    },
    success(msg: string, _opts?: any) { this._show('✅ ' + msg, '#16a34a'); },
    error(msg: string, _opts?: any) { this._show('❌ ' + msg, '#dc2626'); },
};

// ─── Number Formatter ────────────────────────────────────────────────────────
const formatCurrency = (val: number) => val.toFixed(2);

// ─── Audio Beep API ───────────────────────────────────────────────────────────
const playBeep = () => {
    try {
        const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(800, audioCtx.currentTime);
        gainNode.gain.setValueAtTime(0.05, audioCtx.currentTime);
        oscillator.start();
        oscillator.stop(audioCtx.currentTime + 0.1);
    } catch (e) {
        console.error('Audio beep failed', e);
    }
};

// ─── Product Card (Dual Mode) ─────────────────────────────────────────────────
const ProductCard = ({ item, onAdd, exchangeRate, hv }: { item: ItemDocType; onAdd: (item: ItemDocType) => void; exchangeRate: number; hv: boolean }) => {
    const isOutOfStock = (item.stock ?? Infinity) <= 0;
    const isLowStock   = !isOutOfStock && item.minStockAlert != null && (item.stock ?? Infinity) <= item.minStockAlert;

    return (
        <button
            onClick={() => { if (!isOutOfStock) { onAdd(item); } }}
            disabled={isOutOfStock}
            className={`group text-left transition-all duration-150 flex flex-col relative overflow-hidden
                ${isOutOfStock
                    ? 'bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 opacity-60 cursor-not-allowed'
                    : isLowStock
                        ? 'bg-white dark:bg-slate-900 border border-amber-400 dark:border-amber-500/70 hover:border-amber-500 hover:shadow-lg hover:shadow-amber-100/50 dark:hover:shadow-amber-900/20 active:scale-95'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-violet-500 dark:hover:border-violet-500 hover:shadow-lg hover:shadow-violet-200/50 dark:hover:shadow-violet-900/20 active:scale-95'
                }
                ${hv ? 'rounded-2xl p-4 gap-2 min-h-[120px]' : 'rounded-lg p-2.5 gap-1.5 h-24'}
            `}
        >
            {/* Fondo decorativo */}
            <div className="absolute top-0 right-0 w-16 h-16 bg-gradient-to-br from-violet-50 dark:from-violet-950/40 to-transparent -rotate-45 translate-x-8 -translate-y-8 rounded-full z-0 group-hover:scale-150 transition-transform duration-500" />

            {/* Badge de estado de stock */}
            {isOutOfStock && (
                <span className="absolute top-1.5 right-1.5 bg-red-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded z-10 uppercase tracking-wide">
                    Sin Stock
                </span>
            )}
            {isLowStock && (
                <span className="absolute top-1.5 right-1.5 bg-amber-400 text-amber-900 text-[9px] font-black px-1.5 py-0.5 rounded z-10 uppercase tracking-wide">
                    ⚠ Bajo
                </span>
            )}
            {/* Badge de venta por peso */}
            {item.sellBy === 'weight' && !isOutOfStock && (
                <span className="absolute top-1.5 left-1.5 bg-sky-500 text-white text-[9px] font-black px-1.5 py-0.5 rounded z-10 uppercase tracking-wide">
                    ⚖️ Peso
                </span>
            )}

            <div className="flex items-start justify-between gap-1 z-10">
                <span className={`font-bold text-slate-700 dark:text-slate-100 leading-tight group-hover:text-violet-800 dark:group-hover:text-violet-300 transition-colors ${
                    hv ? 'text-xl line-clamp-1' : 'text-xs line-clamp-2'
                }`}>
                    {item.name}
                </span>
            </div>
            <div className="mt-auto flex justify-between items-end z-10 w-full">
                <div className="flex flex-col">
                    <span className={`font-black text-violet-700 dark:text-violet-400 ${hv ? 'text-3xl' : 'text-sm'}`}>
                        ${formatCurrency(item.unitPrice)}
                    </span>
                    {hv && (
                        <span className={`text-xs font-semibold mt-0.5 ${
                            isLowStock ? 'text-amber-600 dark:text-amber-400' : isOutOfStock ? 'text-red-500 dark:text-red-400' : 'text-slate-400'
                        }`}>
                            Stock: {item.stock ?? '—'}
                        </span>
                    )}
                    {!hv && (
                        <span className="text-[10px] text-slate-400 dark:text-slate-400 font-medium leading-none">
                            Bs. {formatCurrency(item.unitPrice * exchangeRate)}
                        </span>
                    )}
                </div>
                {!hv && (
                    <span className="text-[9px] font-bold tracking-wider uppercase text-slate-500 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded px-1.5 py-0.5 truncate max-w-[60px]">
                        {item.category}
                    </span>
                )}
            </div>
        </button>
    );
};

// ─── Cart Row (Dual Mode) ─────────────────────────────────────────────────────
const CartRow = ({
    item, onRemove, onQtyChange, exchangeRate, hv
}: {
    item: import('../contexts/CartProvider').CartItem;
    onRemove: (id: string) => void;
    onQtyChange: (id: string, qty: number) => void;
    exchangeRate: number;
    hv: boolean;
}) => {
    const lineTotal = item.product.unitPrice * item.quantity * (1 - item.discount / 100);
    // Detect touch device so we can prevent keyboard from popping up
    const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    const [confirmingDelete, setConfirmingDelete] = useState(false);

    return (
        <div className={`flex items-center border-b border-slate-100 dark:border-slate-800 last:border-0 group ${
            hv ? 'gap-3 py-3' : 'gap-2 py-2'
        }`}>
            <div className="flex-1 min-w-0">
                <p className={`font-bold text-slate-800 dark:text-slate-100 truncate leading-tight ${hv ? 'text-lg' : 'text-xs'}`}>
                    {item.product.name}
                </p>
                {!hv && (
                    <div className="flex items-center gap-1 mt-0.5">
                        <p className="text-[10px] text-slate-500 dark:text-slate-300 font-medium">${formatCurrency(item.product.unitPrice)}</p>
                        <span className="text-[9px] text-slate-300 dark:text-slate-600">•</span>
                        <p className="text-[9px] text-slate-400 dark:text-slate-400">Bs. {formatCurrency(item.product.unitPrice * exchangeRate)}</p>
                    </div>
                )}
            </div>
            <div className={`flex items-center bg-slate-50 dark:bg-slate-800 rounded-lg border border-slate-100 dark:border-slate-700 ${
                hv ? 'gap-1 p-1' : 'gap-0.5 p-0.5'
            }`}>
                <button
                    onClick={() => onQtyChange(item.product.id, item.quantity - 1)}
                    className={`rounded hover:bg-white dark:hover:bg-slate-700 hover:shadow-sm text-slate-600 dark:text-slate-200 font-bold flex items-center justify-center transition-all ${
                        hv ? 'w-10 h-10 text-2xl' : 'w-7 h-7 text-sm'
                    }`}
                >−</button>
                {isTouchDevice ? (
                    /* On touch devices: show quantity as a tappable span, no keyboard */
                    <span className={`text-center font-bold text-slate-800 dark:text-white select-none ${
                        hv ? 'w-16 text-xl' : 'w-10 text-xs'
                    }`}>
                        {item.quantity}{item.product.unitLabel && item.product.unitLabel !== 'und' ? ` ${item.product.unitLabel}` : ''}
                    </span>
                ) : (
                    <input
                        type="number"
                        min="0.001"
                        step="any"
                        value={item.quantity}
                        onChange={e => {
                            const val = parseFloat(e.target.value);
                            if (!isNaN(val) && val > 0) onQtyChange(item.product.id, val);
                        }}
                        onFocus={e => e.target.select()}
                        className={`text-center font-bold text-slate-800 dark:text-white bg-transparent border-0 focus:outline-none focus:ring-1 focus:ring-violet-400 rounded ${
                            hv ? 'w-16 text-xl' : 'w-10 text-xs'
                        }`}
                    />
                )}
                <button
                    onClick={() => onQtyChange(item.product.id, item.quantity + 1)}
                    className={`rounded hover:bg-white dark:hover:bg-slate-700 hover:shadow-sm text-slate-600 dark:text-slate-200 font-bold flex items-center justify-center transition-all ${
                        hv ? 'w-10 h-10 text-2xl' : 'w-7 h-7 text-sm'
                    }`}
                >+</button>
            </div>
            {item.product.unitLabel && item.product.unitLabel !== 'und' && (
                <span className={`font-bold text-slate-500 dark:text-slate-400 shrink-0 ${hv ? 'text-sm ml-1' : 'text-[10px] ml-0.5'}`}>
                    {item.product.unitLabel}
                </span>
            )}
            <div className={`flex flex-col text-right px-1 ${hv ? 'w-24' : 'w-16'}`}>
                <span className={`font-black text-slate-800 dark:text-white ${hv ? 'text-xl' : 'text-xs'}`}>
                    ${formatCurrency(lineTotal)}
                </span>
                {!hv && (
                    <span className="text-[9px] text-slate-400 dark:text-slate-400 font-medium">
                        Bs. {formatCurrency(lineTotal * exchangeRate)}
                    </span>
                )}
            </div>
            <button
                onClick={() => setConfirmingDelete(true)}
                className={`text-red-500 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-900/60 rounded-lg transition-all leading-none shrink-0 ${
                    hv ? 'opacity-100 p-2.5 text-2xl' : 'opacity-100 md:opacity-0 md:group-hover:opacity-100 p-1.5 text-sm'
                }`}
                title="Eliminar"
            >×</button>

            {confirmingDelete && (
                <div
                    className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-center justify-center p-4"
                    onClick={() => setConfirmingDelete(false)}
                >
                    <div
                        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-2xl max-w-sm w-full p-5 space-y-4"
                        onClick={e => e.stopPropagation()}
                    >
                        <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-950/60 text-red-600 dark:text-red-400 flex items-center justify-center text-xl shrink-0">
                                🗑️
                            </div>
                            <div className="min-w-0">
                                <h3 className="text-base font-black text-slate-800 dark:text-white">
                                    Quitar producto
                                </h3>
                                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                                    ¿Eliminar <strong className="text-slate-700 dark:text-slate-200">"{item.product.name}"</strong> del ticket actual?
                                </p>
                            </div>
                        </div>
                        <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                                type="button"
                                onClick={() => setConfirmingDelete(false)}
                                className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setConfirmingDelete(false);
                                    onRemove(item.product.id);
                                }}
                                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-red-600 hover:bg-red-700 shadow-sm shadow-red-600/20 active:scale-95 transition-all"
                            >
                                Sí, eliminar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

// ─── Success Modal ────────────────────────────────────────────────────────────
const SaleCompleteModal = ({ sale, onClose, exchangeRate, storeName }: { sale: SaleDocType, onClose: () => void, exchangeRate: number, storeName: string }) => {
    const effectiveRate = sale.exchangeRate || exchangeRate;
    const [isPrinting, setIsPrinting] = useState(false);
    const [printMode, setPrintMode] = useState<'thermal' | 'fiscal'>('thermal');
    const [whatsappPhone, setWhatsappPhone] = useState('');
    const [customerName, setCustomerName] = useState<string | undefined>(undefined);
    const { printFiscalSale } = useFiscalPrinter();

    // Auto-fill customer phone if sale was linked to a customer
    useEffect(() => {
        if (!sale.customerId) return;
        const db = getOutboxDB();
        db.customers.get(sale.customerId).then(cust => {
            if (cust) {
                if (cust.phoneNumber) setWhatsappPhone(cust.phoneNumber);
                const fullName = [cust.firstName, cust.lastName].filter(Boolean).join(' ').trim();
                if (fullName) setCustomerName(fullName);
            }
        }).catch(() => {});
    }, [sale.customerId]);

    const handleSendWhatsApp = () => {
        if (!whatsappPhone.trim()) {
            toast.error('Ingresa el número de WhatsApp del cliente (ej. 04121234567)');
            return;
        }
        const ok = openWhatsAppReceipt(whatsappPhone, sale, storeName, effectiveRate, customerName);
        if (!ok) {
            toast.error('Número de teléfono inválido');
        } else {
            toast.success('Abriendo WhatsApp con el ticket...');
        }
    };

    return (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-[70] p-4 print:bg-transparent print:backdrop-blur-none print:p-0">
            <div className="bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-3xl shadow-2xl max-w-md w-full p-6 sm:p-8 text-center print:hidden animate-in zoom-in-95 duration-300 max-h-[92vh] overflow-y-auto relative overflow-hidden">
                {/* ── Halos ambientales de éxito (GPU pura) ── */}
                <div className="absolute -top-16 -left-16 w-36 h-36 bg-emerald-500/20 dark:bg-emerald-400/15 rounded-full blur-2xl pointer-events-none animate-pulse" />
                <div className="absolute -bottom-16 -right-16 w-36 h-36 bg-violet-500/20 dark:bg-violet-400/15 rounded-full blur-2xl pointer-events-none animate-pulse" />

                {/* ── Icono de confirmación con onda de éxito expansiva ── */}
                <div className="relative inline-flex items-center justify-center mb-3">
                    <span className="absolute w-14 h-14 rounded-full bg-emerald-500/30 dark:bg-emerald-400/30 animate-ping pointer-events-none" style={{ animationDuration: '2s' }} />
                    <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-emerald-100 to-emerald-200 dark:from-emerald-950/80 dark:to-emerald-900/60 border-2 border-emerald-500/40 flex items-center justify-center text-3xl shadow-lg shadow-emerald-500/20 relative z-10">
                        ✨
                    </div>
                </div>

                <h2 className="text-2xl font-black text-slate-800 dark:text-white mb-1 tracking-tight">¡Venta Exitosa!</h2>
                <p className="text-slate-500 dark:text-slate-400 text-xs sm:text-sm mb-4 font-medium">Guardada en local, sincronización en cola.</p>
                <div className="bg-slate-50 dark:bg-slate-900 rounded-2xl p-4 mb-4 text-left space-y-2 border border-slate-100 dark:border-slate-700 shadow-inner">
                    <div className="flex justify-between text-sm">
                        <span className="text-slate-500 dark:text-slate-400 font-medium">Ticket ID</span>
                        <span className="font-mono text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 px-2 py-0.5 rounded-md border border-slate-200 dark:border-slate-600">{sale.id.slice(-8).toUpperCase()}</span>
                    </div>
                    <div className="flex justify-between text-sm pt-1">
                        <span className="text-slate-500 dark:text-slate-400 font-medium">Subtotal</span>
                        <span className="font-bold text-slate-700 dark:text-slate-200">${formatCurrency(sale.subtotal)}</span>
                    </div>
                    <div className="flex justify-between text-sm">
                        <span className="text-slate-500 dark:text-slate-400 font-medium">IVA ({sale.taxPercent}%)</span>
                        <span className="font-bold text-slate-700 dark:text-slate-200">${formatCurrency(sale.taxAmount)}</span>
                    </div>
                    <div className="flex justify-between items-center font-bold border-t border-slate-200 dark:border-slate-700 pt-2.5 mt-2">
                        <span className="text-slate-600 dark:text-slate-300">Total Pagado</span>
                        <div className="text-right">
                            <div className="text-xl text-violet-700 dark:text-violet-400 font-black">${formatCurrency(sale.total)}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                                Bs. {formatCurrency(sale.total * effectiveRate)}
                                {sale.rateLabel && sale.rateLabel !== 'Dólar BCV' ? ` (${sale.rateLabel})` : ''}
                            </div>
                        </div>
                    </div>
                </div>

                {/* ── Ticket Digital por WhatsApp ── */}
                <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/70 rounded-2xl p-3.5 mb-4 text-left">
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 mb-2">
                        📲 Enviar Recibo Digital por WhatsApp
                    </label>
                    <div className="flex gap-2">
                        <input
                            type="tel"
                            value={whatsappPhone}
                            onChange={e => setWhatsappPhone(e.target.value)}
                            onKeyDown={e => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleSendWhatsApp();
                                }
                            }}
                            placeholder="Ej: 0412 1234567"
                            className="flex-1 min-w-0 px-3 py-2.5 rounded-xl text-sm font-semibold bg-white dark:bg-slate-800 text-slate-800 dark:text-white placeholder-slate-400 border border-emerald-300 dark:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                        />
                        <button
                            type="button"
                            onClick={handleSendWhatsApp}
                            className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-bold text-xs sm:text-sm rounded-xl shadow-md transition-all whitespace-nowrap flex items-center gap-1.5"
                        >
                            <span>📲</span> Enviar
                        </button>
                    </div>
                </div>

                <div className="flex flex-col gap-2.5">
                    <div className="grid grid-cols-2 gap-2.5">
                        <button onClick={() => { setPrintMode('thermal'); setTimeout(() => window.print(), 50); }} className="w-full bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 dark:hover:bg-slate-600 text-white font-bold py-3.5 px-3 rounded-2xl text-xs sm:text-sm transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5">
                            🖨️ Ticket Térmico
                        </button>
                        <button onClick={() => { setPrintMode('fiscal'); setTimeout(() => window.print(), 50); }} className="w-full bg-blue-600 hover:bg-blue-700 text-white font-bold py-3.5 px-3 rounded-2xl text-xs sm:text-sm transition-all shadow-md active:scale-95 flex items-center justify-center gap-1.5">
                            📄 Factura A4
                        </button>
                    </div>

                    <button onClick={async () => {
                        try {
                            await printFiscalSale(sale);
                            toast.success("Factura fiscal enviada");
                        } catch (e: any) {
                            toast.error(e.message || "Error al imprimir en fiscal");
                        }
                    }} disabled={isPrinting} className="w-full bg-slate-100 dark:bg-slate-700/60 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold py-2.5 rounded-xl text-xs transition-all active:scale-95 flex items-center justify-center gap-2 disabled:opacity-50">
                        {isPrinting ? "⏳ Enviando Ráfaga..." : "🧾 Impresora Fiscal USB"}
                    </button>

                    <button onClick={onClose} className="w-full bg-violet-600 hover:bg-violet-700 text-white font-black py-3.5 rounded-2xl transition-all shadow-lg active:scale-95 mt-1">
                        Nueva Venta [Enter]
                    </button>
                </div>
            </div>
            <div className="hidden print:block absolute inset-0 bg-white">
                {printMode === 'fiscal' ? <FiscalInvoice sale={sale} /> : <Receipt sale={sale} />}
            </div>
        </div>
    );
};

// ─── POS Page ─────────────────────────────────────────────────────────────────

export const PosPage = () => {
    const { items, isLoading } = useItems();
    const { cartItems, totals, addToCart, removeFromCart, setQuantity, clearCart, checkout, exchangeRate, refetchSettings } = useCart();
    const { enableCreditSales, company, businessType, toggleDarkMode, darkMode, exchangeRateEur, exchangeRateUsdt } = useSettings();
    const { user } = useAuth();
    const { isHighVis } = useHighVisibility();
    const { hasOpenShift, currentShift } = useCashShift();
    useSync();

    // Alias for readability in JSX
    const hv = isHighVis;

    const [search, setSearch] = useState('');
    const [categoryFilter, setCategoryFilter] = useState('');
    const [inStockOnly, setInStockOnly] = useState(false);
    const [isProcessing, setIsProcessing] = useState(false);
    const [isSeedingDemo, setIsSeedingDemo] = useState(false);
    const [completedSale, setCompletedSale] = useState<SaleDocType | null>(null);
    const [isSyncingBCV, setIsSyncingBCV] = useState(false);
    const [isCheckoutModalOpen, setIsCheckoutModalOpen] = useState(false);
    const [isShiftModalOpen, setIsShiftModalOpen] = useState(false);
    const [isQuickAmountOpen, setIsQuickAmountOpen] = useState(false);
    const [weightModalItem, setWeightModalItem] = useState<ItemDocType | null>(null);
    const [mobileCartOpen, setMobileCartOpen] = useState(false);
    const searchInputRef = useRef<HTMLInputElement>(null);

    // ── Mapa de Categorías (ID -> Nombre) para no mostrar UUIDs ────────────
    const [categoryMap, setCategoryMap] = useState<Record<string, string>>(() => {
        try {
            const cached = JSON.parse(localStorage.getItem('pos_categories_cache') || '[]');
            if (Array.isArray(cached)) {
                return Object.fromEntries(cached.map((c: any) => [c.id, c.name]));
            }
        } catch { /* ignore */ }
        return {};
    });

    useEffect(() => {
        api.get<any>('/categories')
            .then(res => {
                const list = Array.isArray(res) ? res : res?.data;
                if (Array.isArray(list)) {
                    localStorage.setItem('pos_categories_cache', JSON.stringify(list));
                    setCategoryMap(Object.fromEntries(list.map((c: any) => [c.id, c.name])));
                }
            })
            .catch(() => { /* offline: usar caché local */ });
    }, []);

    const isQuickSalePlaceholder = (item: ItemDocType) => {
        const n = item.name.trim().toLowerCase();
        return n === 'varios / venta rápida' || n === 'venta rápida';
    };

    const visibleItems = useMemo(
        () => items.filter(i => !isQuickSalePlaceholder(i)),
        [items]
    );

    const filtered = useMemo(() => {
        const q = search.toLowerCase().trim();
        let result = visibleItems;
        if (categoryFilter) {
            result = result.filter(i => i.category_id === categoryFilter);
        }
        if (inStockOnly) {
            result = result.filter(i => (i.stock ?? 0) > 0);
        }
        if (!q) return result;
        return result.filter(
            i => i.name.toLowerCase().includes(q) ||
                 (i.category_id && (categoryMap[i.category_id] || i.category_id).toLowerCase().includes(q)) ||
                 (i.itemNumber && i.itemNumber.toLowerCase().includes(q))
        );
    }, [visibleItems, search, categoryFilter, inStockOnly, categoryMap]);

    // ── Unique categories for filter ─────────────────────────
    const categories = useMemo(() => {
        const cats = new Set(visibleItems.map(i => i.category_id).filter(Boolean) as string[]);
        return Array.from(cats).sort((a, b) =>
            (categoryMap[a] || a).localeCompare(categoryMap[b] || b)
        );
    }, [visibleItems, categoryMap]);

    // ── Handler para agregar al carrito (respeta sellBy) ───────────────────
    const handleAddToCart = useCallback((item: ItemDocType) => {
        if (item.sellBy === 'weight') {
            setWeightModalItem(item);
        } else {
            addToCart(item);
            playBeep();
        }
    }, [addToCart]);

    // Barcode Scanner Integration
    useBarcodeScanner(useCallback((barcode) => {
        if (isCheckoutModalOpen || completedSale) return;
        const item = items.find(i =>
            i.itemNumber === barcode ||
            i.id === barcode ||
            i.name.toLowerCase() === barcode.toLowerCase()
        );
        if (item) {
            handleAddToCart(item);   // ← usa el handler que abre modal si es weight
        } else {
            toast.error(`Producto no encontrado: ${barcode}`);
        }
    }, [items, handleAddToCart, isCheckoutModalOpen, completedSale]));

    const processCheckout = async (paymentData: PaymentData) => {
        if (cartItems.length === 0 || isProcessing) return;
        setIsProcessing(true);
        try {
            const sale = await checkout(user?.username ?? 'unknown', paymentData);
            setIsCheckoutModalOpen(false);
            setCompletedSale(sale);
        } catch (err) {
            console.error('Checkout failed:', err);
            toast.error('Error al procesar la venta. Intente de nuevo.');
        } finally {
            setIsProcessing(false);
        }
    };

    const handleSyncBCV = async () => {
        setIsSyncingBCV(true);
        try {
            const token = localStorage.getItem('pos_token');
            const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:8001/api';
            await fetch(`${apiUrl}/settings/bcv/sync`, {
                method: 'POST',
                headers: { 
                    'Authorization': `Bearer ${token}`,
                    'Accept': 'application/json'
                }
            });
            refetchSettings();
            toast.success('Tasa BCV actualizada');
        } catch(e) {
            console.error('Error synchronizing BCV API:', e);
            toast.error('Error al actualizar tasa');
        } finally {
            setIsSyncingBCV(false);
        }
    };

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (completedSale) {
                const isInputFocused = (e.target as HTMLElement)?.tagName === 'INPUT';
                if (e.key === 'Escape' || (e.key === 'Enter' && !isInputFocused)) {
                    e.preventDefault();
                    setCompletedSale(null);
                    searchInputRef.current?.focus();
                }
                return;
            }
            if (isCheckoutModalOpen) return;
            if (e.key === 'F2') { e.preventDefault(); searchInputRef.current?.focus(); }
            else if (e.key === 'F12') { e.preventDefault(); if (cartItems.length > 0) setIsCheckoutModalOpen(true); }
            else if (e.key === 'Escape') { e.preventDefault(); clearCart(); }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [completedSale, isCheckoutModalOpen, cartItems.length, clearCart]);

    return (
        <div className="flex flex-col h-screen bg-slate-50 dark:bg-slate-900 transition-colors">
            {/* ── Navbar (Topbar) ──────────────────────────────────────────────────────── */}
            <header className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between shadow-md shrink-0">
                <div className="flex items-center gap-6">
                    <h1 className="text-xl font-bold tracking-tight">
                        <span className="text-primary mr-2">●</span>{company || 'POS Terminal'}
                    </h1>
                    <nav className="hidden sm:flex gap-4">
                        <Link to="/dashboard" className="text-sm text-slate-300 hover:text-white transition-colors">
                            ← Dashboard
                        </Link>
                        {user?.role?.toUpperCase() === 'SUPER_ADMIN' || user?.role?.toUpperCase() === 'STORE_ADMIN' ? (
                            <Link to="/admin/settings" className="text-sm text-slate-300 hover:text-white transition-colors">
                                Ajustes
                            </Link>
                        ) : null}
                        <button
                            onClick={() => window.open('/display', 'merx_customer_display', 'width=1024,height=768')}
                            className="bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white px-2.5 py-1 rounded-lg text-xs transition-colors border border-slate-700 flex items-center gap-1.5 ml-1"
                            title="Abrir pantalla para el cliente (segundo monitor o tablet)"
                        >
                            <span>🖥️</span>
                            <span className="hidden md:inline font-semibold">Visor Cliente</span>
                        </button>
                        <button
                            onClick={toggleDarkMode}
                            className="bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white px-3 py-1 rounded-lg text-sm transition-colors ml-4"
                            title="Alternar Modo Oscuro"
                        >
                            {darkMode ? '🌞' : '🌙'}
                        </button>
                    </nav>
                </div>
                <div className="flex items-center gap-4">
                    <button
                        onClick={handleSyncBCV}
                        disabled={isSyncingBCV}
                        className="text-xs bg-slate-800 border border-slate-700/80 hover:bg-slate-700 px-3 py-1.5 text-slate-200 rounded-lg font-bold cursor-pointer transition-all flex items-center gap-1.5 active:scale-95 shadow-sm disabled:opacity-50"
                        title="Actualizar Tasa BCV Manualmente"
                    >
                        Tasa BCV: Bs. {formatCurrency(exchangeRate)} <span className={`text-[10px] ${isSyncingBCV ? 'animate-spin' : ''}`}>🔄</span>
                    </button>
                    <button
                        onClick={() => setIsShiftModalOpen(true)}
                        className={`text-xs border px-3 py-1.5 rounded-lg font-bold cursor-pointer transition-all flex items-center gap-1.5 active:scale-95 shadow-sm ${
                            hasOpenShift
                                ? 'bg-emerald-900/50 border-emerald-700/80 hover:bg-emerald-800/50 text-emerald-200'
                                : 'bg-red-900/50 border-red-700/80 hover:bg-red-800/50 text-red-200'
                        }`}
                        title={hasOpenShift ? 'Turno abierto — clic para Corte Z' : 'Sin turno — clic para abrir caja'}
                    >
                        <span className={`w-2 h-2 rounded-full ${hasOpenShift ? 'bg-emerald-400 animate-pulse' : 'bg-red-400'}`} />
                        {hasOpenShift ? `Caja ${currentShift?.terminalId || ''}` : '🔒 Abrir Caja'}
                    </button>
                    {!hv && <div className="h-4 w-px bg-slate-700" />}
                    <div className="flex items-center gap-2 bg-slate-800/50 px-3 py-1.5 rounded-lg border border-slate-700/50">
                        <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse shadow-[0_0_8px_rgba(74,222,128,0.5)]" />
                        <span className="text-slate-300 text-xs font-bold">{user?.username}</span>
                    </div>
                </div>
            </header>

            {/* ── Main Layout (Left: Grid, Right: Cart) ─────────────────────────────── */}
            <main className="flex-1 flex overflow-hidden max-w-[1600px] w-full mx-auto">
                <section className="flex-1 border-r border-slate-200 dark:border-slate-700 flex flex-col bg-white dark:bg-slate-800 transition-colors">
                    {/* Search Bar */}
                    <div className={`bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700 shadow-sm shrink-0 z-10 flex flex-col gap-2 ${
                        hv ? 'px-4 py-2' : 'px-4 py-3'
                    }`}>
                        <div className="flex gap-3 items-center">
                            <div className="relative flex-1">
                                <span className={`absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 ${hv ? 'text-xl' : 'text-sm'}`}>🔍</span>
                                <input
                                    ref={searchInputRef}
                                    type="text"
                                    value={search}
                                    onChange={e => setSearch(e.target.value)}
                                    placeholder={hv ? "Buscar o escanear..." : "Buscar artículo o escanear código de barras... [F2]"}
                                    className={`w-full border-2 border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-white focus:bg-white dark:focus:bg-slate-900 focus:outline-none focus:ring-0 focus:border-violet-500 font-medium transition-all shadow-sm ${
                                        hv
                                            ? 'pl-12 pr-4 py-4 text-xl rounded-2xl'
                                            : 'pl-10 pr-4 py-3 text-sm rounded-xl'
                                    }`}
                                />
                                {search && (
                                    <button
                                        onClick={() => { setSearch(''); searchInputRef.current?.focus(); }}
                                        className={`absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 bg-slate-100 hover:bg-slate-200 dark:bg-slate-700 dark:hover:bg-slate-600 rounded-lg transition-colors ${
                                            hv ? 'p-2 text-xl' : 'p-1'
                                        }`}
                                    >✕</button>
                                )}
                            </div>
                            
                            <button
                                type="button"
                                onClick={() => setIsQuickAmountOpen(true)}
                                className={`flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-black rounded-xl shadow-md shadow-emerald-600/20 transition-all shrink-0 cursor-pointer ${
                                    hv ? 'px-5 py-3.5 text-base' : 'px-3.5 py-2 text-xs'
                                }`}
                                title="Vender con calculadora un monto libre sin producto registrado"
                            >
                                <span className={hv ? 'text-lg' : 'text-sm'}>⚡</span>
                                <span>Venta Rápida</span>
                            </button>

                            <label className="flex items-center gap-2 cursor-pointer bg-slate-100 dark:bg-slate-800 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-200 transition-colors">
                                <input 
                                    type="checkbox" 
                                    checked={inStockOnly}
                                    onChange={e => setInStockOnly(e.target.checked)}
                                    className="rounded border-slate-300 text-violet-600 focus:ring-violet-500" 
                                />
                                <span className="text-xs font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap">Con Stock</span>
                            </label>
                        </div>

                        {/* Category Pills */}
                        {categories.length > 0 && (
                            <div className="flex gap-2 overflow-x-auto scroller pb-1">
                                <button
                                    onClick={() => setCategoryFilter('')}
                                    className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                        categoryFilter === '' 
                                            ? 'bg-violet-600 text-white shadow-sm' 
                                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                    }`}
                                >
                                    Todas
                                </button>
                                {categories.map(cat => (
                                    <button
                                        key={cat}
                                        onClick={() => setCategoryFilter(cat)}
                                        className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                                            categoryFilter === cat 
                                                ? 'bg-violet-600 text-white shadow-sm' 
                                                : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                        }`}
                                    >
                                        {categoryMap[cat] || cat}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Product Grid */}
                    <div className="flex-1 overflow-y-auto p-4 scroller">
                        {isLoading ? (
                            <div className="flex items-center justify-center h-full text-slate-400">
                                <div className="text-center">
                                    <div className="w-8 h-8 border-4 border-violet-200 border-t-violet-500 rounded-full animate-spin mx-auto mb-3" />
                                    <p className="text-sm font-medium animate-pulse text-violet-600">Sincronizando catálogo...</p>
                                </div>
                            </div>
                        ) : filtered.length === 0 ? (
                            <div className="flex flex-col items-center justify-center h-full text-center fade-in p-4">
                                <span className="text-6xl mb-4 grayscale opacity-50">📦</span>
                                {items.length === 0 && !search ? (
                                    <div className="max-w-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-6 shadow-sm">
                                        <h3 className={`font-black text-slate-800 dark:text-slate-100 ${hv ? 'text-2xl' : 'text-lg'}`}>
                                            ¡Tu catálogo está listo para empezar!
                                        </h3>
                                        <p className="text-slate-500 dark:text-slate-400 text-sm mt-1.5 leading-relaxed">
                                            Aún no tienes productos cargados. Puedes probar la caja ahora mismo cargando 5 productos de ejemplo para{' '}
                                            <strong className="text-violet-600 dark:text-violet-400">
                                                {getBusinessTypeInfo(businessType).icon} {getBusinessTypeInfo(businessType).shortLabel}
                                            </strong>.
                                        </p>
                                        <div className="mt-4 flex flex-col sm:flex-row gap-2.5 justify-center">
                                            <button
                                                type="button"
                                                disabled={isSeedingDemo}
                                                onClick={async () => {
                                                    setIsSeedingDemo(true);
                                                    try {
                                                        const count = await seedDemoProductsForTenant(businessType, user?.storeId || 'default-store');
                                                        toast.success(`¡${count} productos de ejemplo cargados!`);
                                                    } catch {
                                                        toast.error('No se pudieron cargar los productos de ejemplo');
                                                    } finally {
                                                        setIsSeedingDemo(false);
                                                    }
                                                }}
                                                className="px-5 py-2.5 bg-violet-600 hover:bg-violet-700 active:scale-95 text-white font-bold text-sm rounded-xl shadow-md transition-all disabled:opacity-50"
                                            >
                                                {isSeedingDemo ? '⏳ Cargando...' : `✨ Cargar 5 Productos de Ejemplo`}
                                            </button>
                                            <Link
                                                to="/admin/inventory"
                                                className="px-4 py-2.5 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 font-bold text-sm rounded-xl transition-all"
                                            >
                                                Ir a Inventario →
                                            </Link>
                                        </div>
                                    </div>
                                ) : (
                                    <>
                                        <h3 className={`font-bold text-slate-700 dark:text-slate-200 ${hv ? 'text-3xl' : 'text-lg'}`}>No hay resultados</h3>
                                        <p className={`text-slate-400 mt-1 max-w-xs leading-relaxed ${hv ? 'text-lg' : 'text-sm'}`}>
                                            Verifica el nombre del producto o escanea un código de barras válido.
                                        </p>
                                    </>
                                )}
                            </div>
                        ) : (
                            <div className={`gap-2.5 pb-10 fade-in grid ${
                                hv
                                    ? 'grid-cols-2 md:grid-cols-3 xl:grid-cols-4'
                                    : 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6'
                            }`}>
                                {filtered.map(item => (
                                    <ProductCard
                                        key={item.id}
                                        item={item}
                                        onAdd={handleAddToCart}
                                        exchangeRate={exchangeRate}
                                        hv={hv}
                                    />
                                ))}
                            </div>
                        )}
                    </div>

                    {!hv && (
                        <div className="px-4 py-1.5 bg-slate-200/50 dark:bg-slate-900/80 border-t border-slate-200 dark:border-slate-700 flex justify-between items-center text-[10px] font-bold text-slate-500 dark:text-slate-400 tracking-wide uppercase shrink-0">
                            <div className="flex items-center gap-2">
                                <div className="w-1.5 h-1.5 rounded-full bg-blue-500" />
                                Dexie Offline Sync
                            </div>
                            <div className="flex gap-4">
                                <span>{filtered.length} Artículos</span>
                                <span className="hidden sm:inline">Atajos: [F2] Búsqueda | [F12] Cobro Rápido | [Esc] Cancelar</span>
                            </div>
                        </div>
                    )}
                </section>

                {/* ── RIGHT: Ticket / Cart (slides in on mobile) ─────────── */}
                <div className={`flex flex-col bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-700 shrink-0 shadow-2xl z-20 transition-transform duration-300 ${
                    hv ? 'w-[420px]' : 'w-80 xl:w-96'
                } fixed inset-y-0 right-0 md:static md:translate-x-0 ${
                    mobileCartOpen ? 'translate-x-0' : 'translate-x-full md:translate-x-0'
                }`}>
                    {/* Cart Header */}
                    <div className={`bg-slate-50 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between shrink-0 ${
                        hv ? 'px-5 py-4' : 'px-4 py-3'
                    }`}>
                        <div className="flex items-center gap-2">
                            <span className={hv ? 'text-3xl' : 'text-xl'}>🧾</span>
                            <div>
                                <h2 className={`font-black text-slate-800 dark:text-white tracking-tight leading-none mb-0.5 ${
                                    hv ? 'text-xl' : 'text-sm'
                                }`}>Ticket Actual</h2>
                                <p className={`font-semibold text-slate-400 uppercase tracking-wider ${
                                    hv ? 'text-sm' : 'text-[10px]'
                                }`}>
                                    {totals.itemCount} artículo{totals.itemCount !== 1 ? 's' : ''}
                                </p>
                            </div>
                        </div>
                        {cartItems.length > 0 && (
                            <button
                                onClick={clearCart}
                                className={`font-bold bg-white dark:bg-slate-700 text-red-500 hover:text-white hover:bg-red-500 border border-slate-200 dark:border-slate-600 hover:border-red-500 rounded-lg transition-all shadow-sm active:scale-95 ${
                                    hv ? 'text-sm px-4 py-2' : 'text-[10px] px-2.5 py-1.5'
                                }`}
                                title="[Esc] Limpiar Todo"
                            >LIMPIAR</button>
                        )}
                    </div>

                    {/* Cart Items */}
                    <div className={`flex-1 overflow-y-auto bg-white dark:bg-slate-900 scroll-smooth relative ${
                        hv ? 'px-5 py-3' : 'px-4 py-2'
                    }`}>
                        {cartItems.length === 0 ? (
                            <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-slate-50/50 dark:bg-slate-800/50">
                                <div className={`bg-slate-100 dark:bg-slate-700 rounded-full flex items-center justify-center mb-3 ${
                                    hv ? 'w-24 h-24' : 'w-16 h-16'
                                }`}>
                                    <span className={`opacity-50 grayscale ${hv ? 'text-5xl' : 'text-3xl'}`}>🛒</span>
                                </div>
                                <h3 className={`font-bold text-slate-700 dark:text-slate-300 ${hv ? 'text-2xl' : 'text-sm'}`}>Carrito Vacío</h3>
                                <p className={`text-slate-400 font-medium mt-1 ${hv ? 'text-base' : 'text-xs'}`}>
                                    {hv ? 'Escanea o toca un producto.' : 'Escanea artículos o selecciónalos del catálogo a la izquierda.'}
                                </p>
                            </div>
                        ) : (
                            <div className="fade-in">
                                {cartItems.map(ci => (
                                    <CartRow
                                        key={ci.product.id}
                                        item={ci}
                                        onRemove={removeFromCart}
                                        onQtyChange={setQuantity}
                                        exchangeRate={exchangeRate}
                                        hv={hv}
                                    />
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Totals + Checkout — In HV mode this becomes a GIANT footer */}
                    <div className={`shrink-0 bg-slate-50 dark:bg-slate-800 border-t-2 border-slate-200 dark:border-slate-700 flex flex-col ${
                        hv ? 'px-6 py-6 gap-4' : 'px-5 py-4 gap-3'
                    }`}>
                        {!hv && (
                            <div className="space-y-2">
                                <div className="flex justify-between items-center text-xs font-semibold text-slate-500 dark:text-slate-400">
                                    <span>Subtotal</span>
                                    <input type="text" readOnly disabled value={`$${formatCurrency(totals.subtotal)}`} className="w-24 bg-transparent border border-slate-200 dark:border-slate-600 rounded-md text-right px-2 py-1 cursor-not-allowed font-mono text-slate-700 dark:text-slate-300" />
                                </div>
                                <div className="flex justify-between items-center text-xs font-semibold text-slate-500 dark:text-slate-400">
                                    <span>IVA ({totals.taxPercent}%)</span>
                                    <input type="text" readOnly disabled value={`$${formatCurrency(totals.taxAmount)}`} className="w-24 bg-transparent border border-slate-200 dark:border-slate-600 rounded-md text-right px-2 py-1 cursor-not-allowed font-mono text-slate-700 dark:text-slate-300" />
                                </div>
                            </div>
                        )}

                        <div className={`flex justify-between items-end ${
                            hv ? '' : 'border-t border-slate-300 dark:border-slate-600 pt-3 mt-3'
                        }`}>
                            <span className={`font-bold text-slate-700 dark:text-slate-300 tracking-tight ${hv ? 'text-2xl mb-2' : 'text-sm mb-1'}`}>TOTAL</span>
                            <div className="text-right flex flex-col items-end">
                                <input type="text" readOnly disabled value={`$${formatCurrency(totals.total)}`} className={`bg-transparent border border-slate-200 dark:border-slate-600 rounded-lg text-right font-black text-violet-700 dark:text-violet-400 cursor-not-allowed w-40 ${hv ? 'text-5xl py-2 w-56' : 'text-2xl py-1 w-36'}`} />
                                <span className={`font-bold text-slate-500 dark:text-slate-400 ${hv ? 'text-xl mt-1' : 'text-xs mt-1'}`}>
                                    Bs. {formatCurrency(totals.total * exchangeRate)}
                                </span>
                            </div>
                        </div>

                        <button
                            onClick={() => setIsCheckoutModalOpen(true)}
                            disabled={cartItems.length === 0 || isProcessing}
                            className={`w-full font-black tracking-wider transition-all
                                bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-700 hover:to-indigo-700
                                text-white shadow-xl shadow-violet-200/50 flex justify-center items-center gap-2
                                border border-violet-500 active:scale-[0.98]
                                disabled:opacity-50 disabled:cursor-not-allowed disabled:shadow-none disabled:active:scale-100 disabled:from-slate-400 disabled:to-slate-400 disabled:border-slate-400
                                ${hv
                                    ? 'py-8 rounded-3xl text-2xl'
                                    : 'py-4 rounded-2xl text-sm'
                                }
                            `}
                        >
                            <span className={hv ? 'text-3xl' : 'text-lg leading-none mt-[-2px]'}>💳</span>
                            <span>VENDER</span>
                            <span className={`font-bold opacity-60 bg-black/10 rounded ${
                                hv ? 'ml-3 text-sm px-2 py-1' : 'ml-2 text-[10px] px-1.5 py-0.5'
                            }`}>[F12]</span>
                        </button>
                    </div>
                </div>
            </main>

            {/* ── Mobile Cart FAB (Floating Action Button) ──────────── */}
            <button
                onClick={() => setMobileCartOpen(!mobileCartOpen)}
                className={`md:hidden fixed bottom-6 right-6 z-30 w-16 h-16 rounded-full shadow-2xl flex items-center justify-center text-white font-black text-lg transition-all active:scale-90 print:hidden ${
                    cartItems.length > 0
                    ? 'bg-gradient-to-br from-violet-600 to-indigo-600 animate-pulse'
                    : 'bg-slate-700'
                }`}
            >
                🛒
                {cartItems.length > 0 && (
                    <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs font-black w-6 h-6 rounded-full flex items-center justify-center shadow-lg">
                        {totals.itemCount}
                    </span>
                )}
            </button>
            {/* Mobile Cart Overlay */}
            {mobileCartOpen && (
                <div
                    className="md:hidden fixed inset-0 bg-black/40 z-10 print:hidden"
                    onClick={() => setMobileCartOpen(false)}
                />
            )}

            {/* ── Modals ──────────────────────────────────────────────── */}
            <CheckoutModal
                isOpen={isCheckoutModalOpen}
                total={totals.total}
                exchangeRate={exchangeRate}
                exchangeRateEur={exchangeRateEur}
                exchangeRateUsdt={exchangeRateUsdt}
                onClose={() => setIsCheckoutModalOpen(false)}
                onConfirm={processCheckout}
                isProcessing={isProcessing}
                enableCreditSales={enableCreditSales}
            />

            {completedSale && (
                <SaleCompleteModal
                    sale={completedSale}
                    onClose={() => setCompletedSale(null)}
                    exchangeRate={exchangeRate}
                    storeName={company}
                />
            )}

            <ShiftManagerModal
                isOpen={isShiftModalOpen}
                onClose={() => setIsShiftModalOpen(false)}
            />

            {/* ── Weight Input Modal (productos a granel) ── */}
            <WeightInputModal
                item={weightModalItem!}
                isOpen={weightModalItem !== null}
                onConfirm={(item, weight) => {
                    addToCart(item, weight);
                    playBeep();
                    setWeightModalItem(null);
                }}
                onClose={() => setWeightModalItem(null)}
            />

            {/* ── Quick Amount / Calculadora Modal ── */}
            <QuickAmountModal
                isOpen={isQuickAmountOpen}
                onClose={() => setIsQuickAmountOpen(false)}
                onAdd={(item) => {
                    addToCart(item);
                    playBeep();
                    toast.success(`Agregado: ${item.name}`);
                }}
                exchangeRate={exchangeRate}
                tenantId={user?.storeId || 'default-store'}
                existingItems={items}
            />

            {/* Global Styles */}
            <style dangerouslySetInnerHTML={{__html: `
                .scroller::-webkit-scrollbar { width: 6px; }
                .scroller::-webkit-scrollbar-track { background: transparent; }
                .scroller::-webkit-scrollbar-thumb { background-color: #cbd5e1; border-radius: 20px; border: 2px solid transparent; background-clip: content-box; }
                .scroller:hover::-webkit-scrollbar-thumb { background-color: #94a3b8; }
                .fade-in { animation: fadeIn 0.2s ease-in-out; }
                @keyframes fadeIn { from { opacity: 0; transform: translateY(2px); } to { opacity: 1; transform: translateY(0); } }
            `}} />
        </div>
    );
};
