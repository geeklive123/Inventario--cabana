<?php

namespace App\Services;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * Convierte exclusivamente los precios provisionales en cero (0) de los productos
 * identificados por su SKU exacto en el JSON de importación (ej. 927 productos en SiteGround)
 * a precios pendientes NULL, conservando intactos el producto de prueba, productos fuera
 * del JSON y cualquier producto importado al que ya se le haya asignado un precio real (> 0 o USD).
 */
class ImportedCatalogZeroPriceNormalizer
{
    public const EXECUTION_LOCK_SETTING_KEY = 'imported_catalog_zero_prices_normalized';

    /**
     * Resuelve rutas relativas desde `backend/` o desde la raíz del repositorio
     * (por ejemplo `backend/storage/imports/catalogo_cabana.json` o `storage/imports/catalogo_cabana.json`).
     */
    public function resolveJsonPath(?string $rawPath): string
    {
        $trimmed = trim((string) $rawPath);
        if ($trimmed === '') {
            return storage_path('imports/catalogo_cabana.json');
        }
        if (is_file($trimmed)) {
            return $trimmed;
        }
        $normalized = str_replace('\\', '/', $trimmed);
        if (str_starts_with($normalized, 'backend/')) {
            $fromBackend = base_path(substr($normalized, strlen('backend/')));
            if (is_file($fromBackend)) {
                return $fromBackend;
            }
        }
        $fromBase = base_path($trimmed);
        if (is_file($fromBase)) {
            return $fromBase;
        }
        return $trimmed;
    }
    /**
     * Extrae la lista única de SKUs exactos como cadenas de texto (conservando ceros iniciales y espacios).
     *
     * @return list<string>
     */
    public function extractExactSkusFromJsonFile(string $jsonPath, ?int $expectedCount = null): array
    {
        if ($jsonPath === '' || !is_file($jsonPath)) {
            throw new RuntimeException("No se encontró el archivo JSON de catálogo importado en: {$jsonPath}");
        }

        $raw = @file_get_contents($jsonPath);
        if ($raw === false || trim($raw) === '') {
            throw new RuntimeException("No se pudo leer o está vacío el archivo JSON de catálogo importado: {$jsonPath}");
        }

        // Quitar BOM UTF-8 si existiera al inicio del archivo.
        if (str_starts_with($raw, "\xEF\xBB\xBF")) {
            $raw = substr($raw, 3);
        }

        try {
            $decoded = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
        } catch (\JsonException $e) {
            throw new RuntimeException("El archivo JSON de catálogo importado no es válido: {$e->getMessage()}", 0, $e);
        }

        $entries = $this->resolveEntriesList($decoded);

        // Prefijo 's:' para impedir que PHP convierta claves numéricas ("0045", "7700000000017") en int.
        $uniqueMap = [];
        foreach ($entries as $idx => $item) {
            $sku = $this->extractSkuString($item, $idx);
            $uniqueMap['s:'.$sku] = $sku;
        }

        if ($uniqueMap === []) {
            throw new RuntimeException('El archivo JSON de importación no contiene ningún SKU válido.');
        }

        $skus = array_values($uniqueMap);
        if ($expectedCount !== null && count($skus) !== $expectedCount) {
            throw new RuntimeException(
                'La cantidad de SKUs únicos en el JSON ('.count($skus).") no coincide con la esperada ({$expectedCount})."
            );
        }

        return $skus;
    }

    /**
     * @return array{
     *   dry_run: bool,
     *   already_executed: bool,
     *   previously_normalized_at: string|null,
     *   batch_id: string|null,
     *   json_unique_skus: int,
     *   matched_in_db: int,
     *   missing_in_db: int,
     *   normalized_to_pending: int,
     *   already_pending: int,
     *   preserved_real_prices: int,
     *   unlisted_zero_price_preserved: int,
     *   sample_normalized_skus: list<string>,
     *   sample_missing_skus: list<string>
     * }
     */
    public function normalizeFromJsonFile(
        string $jsonPath,
        bool $dryRun = false,
        ?int $expectedCount = null,
        ?int $actorUserId = null,
    ): array {
        $resolvedPath = $this->resolveJsonPath($jsonPath);
        $skus = $this->extractExactSkusFromJsonFile($resolvedPath, $expectedCount);

        $skuSet = [];
        foreach ($skus as $sku) {
            $skuSet['s:'.$sku] = true;
        }

        $runner = function () use ($skus, $skuSet, $dryRun, $actorUserId): array {
            $hasPricingSettings = Schema::hasTable('pricing_settings');
            $existingMarker = null;
            if ($hasPricingSettings) {
                $markerQuery = DB::table('pricing_settings')->where('setting_key', self::EXECUTION_LOCK_SETTING_KEY);
                if (!$dryRun) {
                    $markerQuery->lockForUpdate();
                }
                $existingMarker = $markerQuery->first();
            }

            if ($existingMarker !== null && !$dryRun) {
                // Candado de ejecución única: si ya corrió por migración o por comando manual,
                // la segunda invocación no altera ningún registro ni genera auditorías duplicadas.
                return [
                    'dry_run' => false,
                    'already_executed' => true,
                    'previously_normalized_at' => $existingMarker->updated_at !== null ? (string) $existingMarker->updated_at : null,
                    'batch_id' => null,
                    'json_unique_skus' => count($skus),
                    'matched_in_db' => 0,
                    'missing_in_db' => 0,
                    'normalized_to_pending' => 0,
                    'already_pending' => 0,
                    'preserved_real_prices' => 0,
                    'unlisted_zero_price_preserved' => 0,
                    'sample_normalized_skus' => [],
                    'sample_missing_skus' => [],
                ];
            }

            $matchedExactKeys = [];
            $normalizedCount = 0;
            $alreadyPendingCount = 0;
            $preservedRealCount = 0;
            $sampleNormalized = [];
            $batchId = $dryRun ? null : (string) Str::uuid();
            $now = now();
            $hasPriceAudits = Schema::hasTable('product_price_audits');
            $hasAuditLogs = Schema::hasTable('audit_logs');

            foreach (array_chunk($skus, 200) as $chunk) {
                $query = DB::table('products')->whereIn('sku', $chunk)->orderBy('id');
                if (!$dryRun) {
                    $query->lockForUpdate();
                }
                $rows = $query->get();

                foreach ($rows as $row) {
                    $exactKey = 's:'.(string) $row->sku;
                    // Protección frente a colaciones case-insensitive / trailing-space en MySQL:
                    // solo procesar cuando el SKU en BD coincide carácter por carácter con el JSON.
                    if (!isset($skuSet[$exactKey])) {
                        continue;
                    }
                    $matchedExactKeys[$exactKey] = true;

                    $costUsd = property_exists($row, 'cost_usd_cents') && $row->cost_usd_cents !== null
                        ? (int) $row->cost_usd_cents
                        : null;
                    $retailUsd = property_exists($row, 'retail_usd_cents') && $row->retail_usd_cents !== null
                        ? (int) $row->retail_usd_cents
                        : null;
                    $wholesaleUsd = property_exists($row, 'wholesale_usd_cents') && $row->wholesale_usd_cents !== null
                        ? (int) $row->wholesale_usd_cents
                        : null;

                    $isUsdLinked = $costUsd !== null || $retailUsd !== null || $wholesaleUsd !== null;
                    if ($isUsdLinked) {
                        $preservedRealCount++;
                        continue;
                    }

                    $oldCost = $row->cost_cents === null ? null : (int) $row->cost_cents;
                    $oldRetail = $row->retail_cents === null ? null : (int) $row->retail_cents;
                    $oldWholesale = $row->wholesale_cents === null ? null : (int) $row->wholesale_cents;

                    if ($oldRetail === null && $oldWholesale === null && ($oldCost === null || $oldCost > 0)) {
                        $alreadyPendingCount++;
                        continue;
                    }

                    // Si ya se asignaron precios reales de venta (> 0) en ambos tramos, conservarlos intactos.
                    if ($oldRetail !== null && $oldRetail > 0 && $oldWholesale !== null && $oldWholesale > 0) {
                        $preservedRealCount++;
                        continue;
                    }

                    // Transformar únicamente los valores provisionales en cero (0 -> null), conservando cualquier valor real (> 0).
                    $newRetail = ($oldRetail !== null && $oldRetail === 0) ? null : $oldRetail;
                    $newWholesale = ($oldWholesale !== null && $oldWholesale === 0) ? null : $oldWholesale;
                    $newCost = ($oldCost !== null && $oldCost === 0) ? null : $oldCost;

                    if ($newRetail === $oldRetail && $newWholesale === $oldWholesale && $newCost === $oldCost) {
                        $preservedRealCount++;
                        continue;
                    }

                    $normalizedCount++;
                    if (count($sampleNormalized) < 10) {
                        $sampleNormalized[] = (string) $row->sku;
                    }

                    if (!$dryRun) {
                        $nextVersion = (property_exists($row, 'pricing_version') && $row->pricing_version !== null
                            ? (int) $row->pricing_version
                            : 1) + 1;

                        $updatePayload = [
                            'cost_cents' => $newCost,
                            'retail_cents' => $newRetail,
                            'wholesale_cents' => $newWholesale,
                            'updated_at' => $now,
                        ];
                        if (property_exists($row, 'pricing_version')) {
                            $updatePayload['pricing_version'] = $nextVersion;
                        }
                        if (property_exists($row, 'prices_updated_at')) {
                            $updatePayload['prices_updated_at'] = $now;
                        }

                        DB::table('products')->where('id', $row->id)->update($updatePayload);

                        if ($hasPriceAudits) {
                            DB::table('product_price_audits')->insert([
                                'product_id' => (int) $row->id,
                                'user_id' => $actorUserId,
                                'source' => 'imported_zero_cleanup',
                                'batch_id' => $batchId,
                                'old_values' => json_encode([
                                    'cost_usd_cents' => null,
                                    'retail_usd_cents' => null,
                                    'wholesale_usd_cents' => null,
                                    'cost_cents' => $oldCost,
                                    'retail_cents' => $oldRetail,
                                    'wholesale_cents' => $oldWholesale,
                                ], JSON_THROW_ON_ERROR),
                                'new_values' => json_encode([
                                    'cost_usd_cents' => null,
                                    'retail_usd_cents' => null,
                                    'wholesale_usd_cents' => null,
                                    'cost_cents' => $newCost,
                                    'retail_cents' => $newRetail,
                                    'wholesale_cents' => $newWholesale,
                                ], JSON_THROW_ON_ERROR),
                                'exchange_rates_snapshot' => null,
                                'created_at' => $now,
                            ]);
                        }

                        if ($hasAuditLogs) {
                            $changes = [];
                            if ($oldCost !== $newCost) {
                                $changes[] = ['field' => 'cost_cents', 'from' => $oldCost, 'to' => $newCost];
                            }
                            if ($oldRetail !== $newRetail) {
                                $changes[] = ['field' => 'retail_cents', 'from' => $oldRetail, 'to' => $newRetail];
                            }
                            if ($oldWholesale !== $newWholesale) {
                                $changes[] = ['field' => 'wholesale_cents', 'from' => $oldWholesale, 'to' => $newWholesale];
                            }
                            AuditLog::record(
                                'product.imported_prices_pending',
                                ['type' => 'product', 'id' => (int) $row->id, 'label' => $row->name.' ('.$row->sku.')'],
                                $changes,
                                ['batch_id' => $batchId],
                                null,
                                $actorUserId,
                            );
                        }
                    }
                }
            }

            $missingSkus = [];
            foreach ($skus as $sku) {
                if (!isset($matchedExactKeys['s:'.$sku])) {
                    $missingSkus[] = $sku;
                }
            }

            // Contar productos con precio 0 en BD que NO están en el JSON y por tanto permanecieron intactos.
            $zeroRows = DB::table('products')
                ->where(function ($q) {
                    $q->where('retail_cents', 0)->orWhere('wholesale_cents', 0);
                })
                ->select('sku')
                ->get();
            $unlistedZeroPreserved = 0;
            foreach ($zeroRows as $zRow) {
                if (!isset($skuSet['s:'.(string) $zRow->sku])) {
                    $unlistedZeroPreserved++;
                }
            }

            if (!$dryRun && $hasPricingSettings) {
                DB::table('pricing_settings')->updateOrInsert(
                    ['setting_key' => self::EXECUTION_LOCK_SETTING_KEY],
                    [
                        'value_cents' => $normalizedCount,
                        'updated_by_user_id' => $actorUserId,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ],
                );
            }

            return [
                'dry_run' => $dryRun,
                'already_executed' => $existingMarker !== null,
                'previously_normalized_at' => $existingMarker && $existingMarker->updated_at !== null
                    ? (string) $existingMarker->updated_at
                    : null,
                'batch_id' => $batchId,
                'json_unique_skus' => count($skus),
                'matched_in_db' => count($matchedExactKeys),
                'missing_in_db' => count($missingSkus),
                'normalized_to_pending' => $normalizedCount,
                'already_pending' => $alreadyPendingCount,
                'preserved_real_prices' => $preservedRealCount,
                'unlisted_zero_price_preserved' => $unlistedZeroPreserved,
                'sample_normalized_skus' => $sampleNormalized,
                'sample_missing_skus' => array_slice($missingSkus, 0, 10),
            ];
        };

        return $dryRun ? $runner() : DB::transaction($runner, 3);
    }

    /**
     * @return list<mixed>
     */
    private function resolveEntriesList(mixed $decoded): array
    {
        if (!is_array($decoded)) {
            throw new RuntimeException('El archivo JSON de importación debe contener una lista o un objeto con productos.');
        }

        if (array_is_list($decoded)) {
            return $decoded;
        }

        foreach (['products', 'productos', 'items', 'data', 'skus'] as $wrapperKey) {
            if (isset($decoded[$wrapperKey]) && is_array($decoded[$wrapperKey]) && array_is_list($decoded[$wrapperKey])) {
                return $decoded[$wrapperKey];
            }
        }

        throw new RuntimeException('Estructura JSON no reconocida: se esperaba una lista de productos o una clave products/items/data/skus.');
    }

    private function extractSkuString(mixed $item, int $index): string
    {
        if (is_string($item)) {
            if ($item === '') {
                throw new RuntimeException("El elemento #{$index} del JSON tiene un SKU vacío.");
            }
            return $item;
        }

        if (is_array($item)) {
            foreach (['sku', 'SKU', 'codigo_sku', 'CODIGO_SKU', 'cod_sku', 'COD_SKU'] as $key) {
                if (array_key_exists($key, $item) && is_string($item[$key]) && $item[$key] !== '') {
                    return $item[$key];
                }
            }
        }

        throw new RuntimeException("El elemento #{$index} del JSON no contiene un campo 'sku' de tipo texto válido.");
    }
}
