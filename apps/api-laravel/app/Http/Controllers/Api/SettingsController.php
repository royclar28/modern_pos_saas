<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Store;
use App\Models\StoreConfig;
use App\Services\BcvService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

class SettingsController extends Controller
{
    public function __construct(
        private readonly BcvService $bcv,
    ) {}

    /**
     * Default values for every setting key.
     */
    private const DEFAULTS = [
        'default_tax_rate'    => '0',
        'currency_symbol'     => '$',
        'company'             => 'Mi Negocio',
        'business_type'       => 'MINIMARKET',
        'timezone'            => 'America/Caracas',
        'language'            => 'es',
        'enable_credit_sales' => 'false',
        'primaryColor'        => '#7C3AED',
        'rif'                 => '',
        'whatsapp_number'     => '',
        'owner_email'         => '',
        'catalog_enabled'     => 'true',
    ];

    /**
     * GET /api/settings
     * Returns the current tenant's settings merged with defaults,
     * plus the live BCV exchange rate.
     */
    public function getSettings(Request $request)
    {
        // Load all config rows for this tenant (HasTenant scope applies automatically)
        $dbRows = StoreConfig::all()->pluck('value', 'key')->toArray();

        // Merge: defaults → DB values (DB wins)
        $settings = array_merge(self::DEFAULTS, $dbRows);

        // Pull store name and business_type from the stores table as authoritative source
        $store = Store::find(Auth::user()->tenant_id);
        if ($store) {
            if (!isset($dbRows['company']) || empty($dbRows['company'])) {
                $settings['company'] = $store->name;
            }
            if (!isset($dbRows['business_type']) && $store->business_type) {
                $settings['business_type'] = $store->business_type;
            }
            $settings['logo_url'] = $store->logo_url;
            $settings['whatsapp_number'] = $store->whatsapp_number ?? ($dbRows['whatsapp_number'] ?? '');
            $settings['owner_email'] = $store->owner_email ?? ($dbRows['owner_email'] ?? '');
            $settings['rif'] = $store->rif ?? ($dbRows['rif'] ?? '');
            $settings['catalog_enabled'] = (bool) $store->catalog_enabled;
        }

        // Append live exchange rates (BCV USD, BCV EUR, Binance USDT)
        $rates = $this->bcv->getAllRates();
        $settings['exchange_rate'] = (string) ($rates['usd'] ?? 36.5);
        $settings['exchange_rate_eur'] = (string) ($rates['eur'] ?? $rates['usd'] ?? 36.5);
        $settings['exchange_rate_usdt'] = (string) ($rates['usdt'] ?? $rates['usd'] ?? 36.5);
        $settings['exchange_rates_updated_at'] = $rates['updated_at'] ?? null;

        return response()->json($settings);
    }

    /**
     * PATCH /api/settings
     * Persists a partial or full settings payload to the store_configs table.
     * Only whitelisted keys are accepted.
     */
    public function updateSettings(Request $request)
    {
        $allowed = array_keys(self::DEFAULTS);

        $request->validate([
            'default_tax_rate'    => 'sometimes|numeric|min:0|max:100',
            'currency_symbol'     => 'sometimes|string|max:5',
            'company'             => 'sometimes|string|max:255',
            'business_type'       => ['sometimes', 'string', \Illuminate\Validation\Rule::in(Store::BUSINESS_TYPES)],
            'timezone'            => 'sometimes|string|max:100',
            'language'            => 'sometimes|string|max:10',
            'enable_credit_sales' => 'sometimes|in:true,false',
            'primaryColor'        => ['sometimes', 'regex:/^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/'],
            'rif'                 => 'sometimes|nullable|string|max:50',
            'whatsapp_number'     => 'sometimes|nullable|string|max:30',
            'owner_email'         => 'sometimes|nullable|email|max:255',
            'catalog_enabled'     => 'sometimes|in:true,false,1,0',
        ]);

        $tenantId = Auth::user()->tenant_id;
        $previousBusinessType = Store::where('id', $tenantId)->value('business_type');

        foreach ($allowed as $key) {
            if ($request->has($key)) {
                StoreConfig::withoutGlobalScopes()->updateOrCreate(
                    ['tenant_id' => $tenantId, 'key' => $key],
                    ['value' => (string) $request->input($key)]
                );
            }
        }

        // If company name, business_type, rif, whatsapp_number, or owner_email changed, update the Store row
        $storeUpdates = [];
        if ($request->has('company')) {
            $storeUpdates['name'] = $request->input('company');
        }
        if ($request->has('business_type')) {
            $storeUpdates['business_type'] = $request->input('business_type');
        }
        if ($request->has('rif')) {
            $storeUpdates['rif'] = $request->input('rif');
        }
        if ($request->has('whatsapp_number')) {
            $storeUpdates['whatsapp_number'] = $request->input('whatsapp_number');
        }
        if ($request->has('owner_email')) {
            $storeUpdates['owner_email'] = $request->input('owner_email');
        }
        if ($request->has('catalog_enabled')) {
            $storeUpdates['catalog_enabled'] = filter_var($request->input('catalog_enabled'), FILTER_VALIDATE_BOOLEAN);
        }
        if (!empty($storeUpdates)) {
            Store::where('id', $tenantId)->update($storeUpdates);
        }

        // Si cambió el rubro, reemplazar categorías vacías (sin productos) por las del nuevo rubro
        if ($request->has('business_type') && strtoupper((string) $request->input('business_type')) !== strtoupper((string) $previousBusinessType)) {
            CategoryController::syncCategoriesForBusinessType(
                $tenantId,
                strtoupper((string) $request->input('business_type')),
                replaceEmpty: true
            );
        }

        return response()->json(['status' => 'ok', 'message' => 'Configuración guardada correctamente.']);
    }
    /**
     * Get the official exchange rate (e.g. BCV for Venezuela).
     * This endpoint is public or protected depending on business rules.
     */
    public function getBcvRate(Request $request)
    {
        // Si es POST (sync forzado), refrescar ignorando caché
        $rates = $request->isMethod('POST')
            ? $this->bcv->refreshAll()
            : $this->bcv->getAllRates();

        if (!empty($rates['error']) && empty($rates['usd'])) {
            return response()->json([
                'status' => 'error',
                'message' => 'Error al obtener tasa BCV: ' . $rates['error'],
                'rate' => $this->bcv->fallbackRate(),
                'eur_rate' => $this->bcv->fallbackRate(),
                'usdt_rate' => $this->bcv->fallbackRate(),
                'source' => 'Fallback Local'
            ], 500);
        }

        return response()->json([
            'status'     => 'ok',
            'rate'       => $rates['usd'],
            'eur_rate'   => $rates['eur'],
            'usdt_rate'  => $rates['usdt'],
            'updated_at' => $rates['updated_at'],
            'source'     => $rates['sources']['usd'] ?? 'BCV (Oficial)',
            'sources'    => $rates['sources'] ?? [],
        ]);
    }
}
