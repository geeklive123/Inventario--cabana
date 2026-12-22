<?php

use App\Services\ImportedCatalogZeroPriceNormalizer;
use Illuminate\Database\Migrations\Migration;

return new class extends Migration {
    public function up(): void
    {
        $jsonPath = config('pos.imported_catalog_json_path');
        if (!is_string($jsonPath) || trim($jsonPath) === '') {
            // En entornos sin ruta CABANA_IMPORTED_CATALOG_JSON configurada no se altera ningún registro;
            // en SiteGround puede ejecutarse vía esta variable al migrar o con `php artisan cabana:normalizar-precios-importados`.
            return;
        }

        $expectedCount = config('pos.imported_catalog_expected_count');
        $expectedInt = is_int($expectedCount) ? $expectedCount : null;

        app(ImportedCatalogZeroPriceNormalizer::class)->normalizeFromJsonFile(
            trim($jsonPath),
            false,
            $expectedInt,
        );
    }

    public function down(): void
    {
        // Migración de limpieza de datos controlada: no reasigna precios ficticios 0 sobre precios pendientes NULL.
    }
};
