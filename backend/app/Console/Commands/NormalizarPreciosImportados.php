<?php

namespace App\Console\Commands;

use App\Services\ImportedCatalogZeroPriceNormalizer;
use Illuminate\Console\Command;
use RuntimeException;

class NormalizarPreciosImportados extends Command
{
    protected $signature = 'cabana:normalizar-precios-importados
        {json? : Ruta al archivo JSON de importación con los SKU exactos}
        {--dry-run : Simula y muestra el impacto sin modificar ningún registro}
        {--expect-count= : Valida la cantidad exacta de SKUs únicos esperados en el JSON (ej. 927)}';

    protected $description = 'Convierte precios provisionales en 0 a NULL pendiente únicamente para los SKU exactos del JSON de importación.';

    public function handle(ImportedCatalogZeroPriceNormalizer $normalizer): int
    {
        $jsonArg = $this->argument('json');
        $rawPath = is_string($jsonArg) && trim($jsonArg) !== ''
            ? trim($jsonArg)
            : (string) (config('pos.imported_catalog_json_path') ?? '');
        $jsonPath = $normalizer->resolveJsonPath($rawPath);

        $expectOpt = $this->option('expect-count');
        $expectedCount = null;
        if ($expectOpt !== null && $expectOpt !== '') {
            if (!ctype_digit((string) $expectOpt) || (int) $expectOpt < 1) {
                $this->error('La opción --expect-count debe ser un entero positivo (por ejemplo --expect-count=927).');
                return self::FAILURE;
            }
            $expectedCount = (int) $expectOpt;
        } elseif (config('pos.imported_catalog_expected_count') !== null) {
            $expectedCount = (int) config('pos.imported_catalog_expected_count');
        }

        $dryRun = (bool) $this->option('dry-run');

        try {
            $summary = $normalizer->normalizeFromJsonFile($jsonPath, $dryRun, $expectedCount);
        } catch (RuntimeException $e) {
            $this->error($e->getMessage());
            return self::FAILURE;
        }

        if (!$dryRun && ($summary['already_executed'] ?? false)) {
            $when = $summary['previously_normalized_at'] ?? 'anteriormente';
            $this->info("OMITIDO POR CANDADO DE EJECUCIÓN ÚNICA: la normalización ya fue aplicada ({$when}). No se modificó ningún registro.");
            return self::SUCCESS;
        }

        $this->info($dryRun
            ? 'SIMULACIÓN (--dry-run): no se modificó ningún producto en la base de datos.'
            : 'NORMALIZACIÓN APLICADA: precios provisionales convertidos a NULL pendiente.'
        );

        $this->table(
            ['Indicador', 'Valor'],
            [
                ['Modo', $dryRun ? 'Simulación (dry-run)' : 'Aplicado en transacción'],
                ['Ya ejecutado previamente', ($summary['already_executed'] ?? false) ? ('Sí ('.($summary['previously_normalized_at'] ?? '').')') : 'No'],
                ['Lote auditoría', $summary['batch_id'] ?? '—'],
                ['SKUs únicos en JSON', (string) $summary['json_unique_skus']],
                ['SKUs encontrados en BD', (string) $summary['matched_in_db']],
                ['SKUs del JSON no presentes en BD', (string) $summary['missing_in_db']],
                ['Productos normalizados (0 -> NULL)', (string) $summary['normalized_to_pending']],
                ['Productos ya pendientes (NULL)', (string) $summary['already_pending']],
                ['Productos importados con precios reales conservados', (string) $summary['preserved_real_prices']],
                ['Productos con precio 0 fuera del JSON conservados', (string) $summary['unlisted_zero_price_preserved']],
            ]
        );

        if ($summary['sample_normalized_skus'] !== []) {
            $this->line('Muestra de SKUs normalizados: '.implode(', ', $summary['sample_normalized_skus']));
        }
        if ($summary['sample_missing_skus'] !== []) {
            $this->warn('Muestra de SKUs no encontrados en BD: '.implode(', ', $summary['sample_missing_skus']));
        }

        return self::SUCCESS;
    }
}
