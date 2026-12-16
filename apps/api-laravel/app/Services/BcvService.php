<?php

declare(strict_types=1);

namespace App\Services;

use DOMDocument;
use DOMXPath;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * BcvService — Obtiene tasas de cambio USD/VES (BCV), EUR/VES (BCV) y USDT/VES (Binance P2P).
 *
 * Usa web scraping oficial del BCV + Binance P2P con fallback a ve.dolarapi.com
 * y caché de 2 horas (más respaldo de última tasa válida).
 */
class BcvService
{
    private const CACHE_KEY = 'bcv_usd_rate';
    private const ALL_RATES_CACHE_KEY = 'bcv_all_rates_v1';
    private const LAST_GOOD_CACHE_KEY = 'bcv_last_good_rates_v1';
    private const CACHE_TTL = 7200; // 2 horas
    private const BACKUP_TTL = 2592000; // 30 días
    private const FALLBACK_RATE = 36.5;
    private const BCV_URL = 'https://www.bcv.org.ve/';
    private const BINANCE_P2P_URL = 'https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search';
    private const DOLARAPI_USD_URL = 'https://ve.dolarapi.com/v1/dolares/oficial';
    private const DOLARAPI_EUR_URL = 'https://ve.dolarapi.com/v1/euros/oficial';
    private const DOLARAPI_PARALELO_URL = 'https://ve.dolarapi.com/v1/dolares/paralelo';

    /**
     * Obtener la tasa BCV USD vigente con fallback en caché (compatibilidad hacia atrás).
     *
     * @return array{rate: float, updated_at: string, source: string}
     */
    public function getRate(): array
    {
        $all = $this->getAllRates();

        if (!empty($all['error']) && empty($all['usd'])) {
            return ['error' => $all['error']];
        }

        return [
            'rate'       => $all['usd'],
            'updated_at' => $all['updated_at'],
            'source'     => $all['sources']['usd'] ?? 'BCV (Oficial)',
        ];
    }

    /**
     * Obtener todas las tasas: USD BCV, EUR BCV y USDT Binance P2P.
     *
     * @return array{
     *   usd: float,
     *   eur: float,
     *   usdt: float,
     *   updated_at: string,
     *   sources: array{usd: string, eur: string, usdt: string},
     *   error?: string
     * }
     */
    public function getAllRates(): array
    {
        $cached = Cache::get(self::ALL_RATES_CACHE_KEY);
        if (is_array($cached) && !empty($cached['usd']) && !empty($cached['eur']) && !empty($cached['usdt'])) {
            return $cached;
        }

        $rates = $this->fetchAllRates();

        if (empty($rates['error'])) {
            Cache::put(self::ALL_RATES_CACHE_KEY, $rates, self::CACHE_TTL);
            Cache::put(self::LAST_GOOD_CACHE_KEY, $rates, self::BACKUP_TTL);
        }

        return $rates;
    }

    /**
     * Forzar refresco de todas las tasas (ignora caché).
     */
    public function refresh(): array
    {
        Cache::forget(self::CACHE_KEY);
        Cache::forget(self::ALL_RATES_CACHE_KEY);
        return $this->getRate();
    }

    /**
     * Forzar refresco y devolver todas las tasas (USD, EUR, USDT).
     */
    public function refreshAll(): array
    {
        Cache::forget(self::CACHE_KEY);
        Cache::forget(self::ALL_RATES_CACHE_KEY);
        return $this->getAllRates();
    }

    /**
     * Tasa de fallback segura cuando todo falla.
     */
    public function fallbackRate(): float
    {
        $backup = Cache::get(self::LAST_GOOD_CACHE_KEY);
        if (is_array($backup) && !empty($backup['usd'])) {
            return (float) $backup['usd'];
        }
        return self::FALLBACK_RATE;
    }

    // ─── Private ────────────────────────────────────────────────

    private function fetchAllRates(): array
    {
        $backup = Cache::get(self::LAST_GOOD_CACHE_KEY);
        $bcvHtml = $this->fetchBcvHtml();

        // 1) USD Oficial (BCV -> DolarApi -> Backup)
        $usd = $bcvHtml['usd'] ?? null;
        $usdSource = $usd ? ($bcvHtml['usd_source'] ?? 'BCV (Oficial)') : '';

        if (!$usd) {
            $usd = $this->fetchDolarApiAverage(self::DOLARAPI_USD_URL);
            if ($usd) {
                $usdSource = 'DolarApi (BCV)';
            }
        }

        // 2) EUR Oficial (BCV -> DolarApi -> Backup)
        $eur = $bcvHtml['eur'] ?? null;
        $eurSource = $eur ? ($bcvHtml['eur_source'] ?? 'BCV Euro (Oficial)') : '';

        if (!$eur) {
            $eur = $this->fetchDolarApiAverage(self::DOLARAPI_EUR_URL);
            if ($eur) {
                $eurSource = 'DolarApi (Euro BCV)';
            }
        }

        // 3) USDT Binance P2P (Binance P2P -> DolarApi Paralelo -> Backup)
        $usdt = $this->fetchBinanceP2pRate();
        $usdtSource = $usdt ? 'Binance P2P (USDT)' : '';

        if (!$usdt) {
            $usdt = $this->fetchDolarApiAverage(self::DOLARAPI_PARALELO_URL);
            if ($usdt) {
                $usdtSource = 'DolarApi (Paralelo)';
            }
        }

        // Si falló completamente obtener el USD vivo, intentamos respaldo antes de marcar error
        if (!$usd) {
            if (is_array($backup) && !empty($backup['usd'])) {
                $usd = (float) $backup['usd'];
                $usdSource = 'Caché anterior';
            } else {
                return [
                    'usd'        => self::FALLBACK_RATE,
                    'eur'        => $eur ?: self::FALLBACK_RATE,
                    'usdt'       => $usdt ?: self::FALLBACK_RATE,
                    'updated_at' => now()->toIso8601String(),
                    'sources'    => [
                        'usd'  => 'Fallback Local',
                        'eur'  => $eurSource ?: 'Fallback Local',
                        'usdt' => $usdtSource ?: 'Fallback Local',
                    ],
                    'error'      => 'No se pudo obtener la tasa BCV en línea.',
                ];
            }
        }

        if (!$eur) {
            $eur = (is_array($backup) && !empty($backup['eur'])) ? (float) $backup['eur'] : $usd;
            $eurSource = $eurSource ?: 'Fallback USD';
        }

        if (!$usdt) {
            $usdt = (is_array($backup) && !empty($backup['usdt'])) ? (float) $backup['usdt'] : $usd;
            $usdtSource = $usdtSource ?: 'Fallback USD';
        }

        return [
            'usd'        => round($usd, 4),
            'eur'        => round($eur, 4),
            'usdt'       => round($usdt, 4),
            'updated_at' => now()->toIso8601String(),
            'sources'    => [
                'usd'  => $usdSource,
                'eur'  => $eurSource,
                'usdt' => $usdtSource,
            ],
        ];
    }

    private function fetchBcvHtml(): array
    {
        try {
            $response = Http::withoutVerifying()
                ->timeout(8)
                ->get(self::BCV_URL);

            if ($response->failed()) {
                return [];
            }

            $html = $response->body();
            $dom = new DOMDocument();
            @$dom->loadHTML($html);
            $xpath = new DOMXPath($dom);

            $result = [];

            // USD
            $usd = $this->extractBcvCurrency($xpath, $html, 'dolar');
            if ($usd !== null) {
                $result['usd'] = $usd['rate'];
                $result['usd_source'] = $usd['method'] === 'xpath' ? 'BCV (Oficial)' : 'BCV (Regex)';
            }

            // EUR
            $eur = $this->extractBcvCurrency($xpath, $html, 'euro');
            if ($eur !== null) {
                $result['eur'] = $eur['rate'];
                $result['eur_source'] = $eur['method'] === 'xpath' ? 'BCV Euro (Oficial)' : 'BCV Euro (Regex)';
            }

            return $result;
        } catch (\Throwable) {
            return [];
        }
    }

    /**
     * @return array{rate: float, method: string}|null
     */
    private function extractBcvCurrency(DOMXPath $xpath, string $html, string $divId): ?array
    {
        $nodes = $xpath->query("//div[@id=\"{$divId}\"]//strong");
        if ($nodes && $nodes->length > 0) {
            $rateText = trim((string) $nodes->item(0)->nodeValue);
            $rateFloat = $this->parseVenezuelanNumber($rateText);
            if ($rateFloat > 0) {
                return ['rate' => $rateFloat, 'method' => 'xpath'];
            }
        }

        if (preg_match('/<div id="' . preg_quote($divId, '/') . '".*?<strong>\s*([0-9.]+,[0-9]+)\s*<\/strong>/is', $html, $matches)) {
            $rateFloat = $this->parseVenezuelanNumber($matches[1]);
            if ($rateFloat > 0) {
                return ['rate' => $rateFloat, 'method' => 'regex'];
            }
        }

        return null;
    }

    private function parseVenezuelanNumber(string $raw): float
    {
        $clean = trim($raw);
        if ($clean === '') {
            return 0.0;
        }
        // BCV usa punto para miles (1.021,45) y coma para decimales
        if (str_contains($clean, ',')) {
            $clean = str_replace('.', '', $clean);
            $clean = str_replace(',', '.', $clean);
        }
        return (float) $clean;
    }

    private function fetchBinanceP2pRate(): ?float
    {
        try {
            $response = Http::timeout(6)
                ->withHeaders([
                    'Accept'       => 'application/json',
                    'Content-Type' => 'application/json',
                    'User-Agent'   => 'Mozilla/5.0 (compatible; MerxPOS/1.0)',
                ])
                ->post(self::BINANCE_P2P_URL, [
                    'asset'         => 'USDT',
                    'fiat'          => 'VES',
                    'merchantCheck' => false,
                    'page'          => 1,
                    'payTypes'      => [],
                    'publisherType' => null,
                    'rows'          => 5,
                    'tradeType'     => 'BUY',
                ]);

            if ($response->failed()) {
                return null;
            }

            $json = $response->json();
            $items = $json['data'] ?? [];
            if (!is_array($items) || count($items) === 0) {
                return null;
            }

            $prices = [];
            foreach ($items as $row) {
                $price = (float) ($row['adv']['price'] ?? 0);
                if ($price > 0) {
                    $prices[] = $price;
                }
            }

            if (count($prices) === 0) {
                return null;
            }

            return array_sum($prices) / count($prices);
        } catch (\Throwable) {
            return null;
        }
    }

    private function fetchDolarApiAverage(string $url): ?float
    {
        try {
            $response = Http::timeout(6)->get($url);
            if ($response->failed()) {
                return null;
            }
            $json = $response->json();
            $avg = (float) ($json['promedio'] ?? 0);
            return $avg > 0 ? $avg : null;
        } catch (\Throwable) {
            return null;
        }
    }
}
