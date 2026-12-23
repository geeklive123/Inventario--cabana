<?php

namespace App\Http\Controllers;

use App\Services\ExchangeRateService;
use App\Services\UsdPricingService;
use App\Support\TextInput;
use App\Support\XlsxSpreadsheet;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class AdminPriceExcelController extends Controller
{
    public const TEMPLATE_HEADERS = [
        'SKU',
        'Código de fábrica',
        'Nombre del producto',
        'Categoría',
        'COSTO_COMPRA_USD',
        'PRECIO_PUBLICO_USD',
        'PRECIO_MAYORISTA_USD',
    ];

    public const EXPLICIT_CLEAR_TOKEN = 'BORRAR';

    public function __construct(
        private readonly ExchangeRateService $exchangeRates = new ExchangeRateService(),
        private readonly UsdPricingService $pricing = new UsdPricingService(),
    ) {}

    public function export()
    {
        $products = DB::table('products')
            ->orderBy('name')
            ->orderBy('id')
            ->get([
                'sku',
                'factory_code',
                'name',
                'category',
                'cost_usd_cents',
                'retail_usd_cents',
                'wholesale_usd_cents',
            ]);

        $rows = [];
        foreach ($products as $p) {
            $rows[] = [
                ['type' => 'text', 'value' => (string) $p->sku],
                ['type' => 'text', 'value' => (string) ($p->factory_code ?? '')],
                ['type' => 'text', 'value' => (string) $p->name],
                ['type' => 'text', 'value' => (string) ($p->category ?? '')],
                $p->cost_usd_cents === null
                    ? ['type' => 'blank', 'value' => null]
                    : ['type' => 'number', 'value' => UsdPricingService::formatUsdCents((int) $p->cost_usd_cents)],
                $p->retail_usd_cents === null
                    ? ['type' => 'blank', 'value' => null]
                    : ['type' => 'number', 'value' => UsdPricingService::formatUsdCents((int) $p->retail_usd_cents)],
                $p->wholesale_usd_cents === null
                    ? ['type' => 'blank', 'value' => null]
                    : ['type' => 'number', 'value' => UsdPricingService::formatUsdCents((int) $p->wholesale_usd_cents)],
            ];
        }

        $binary = XlsxSpreadsheet::writeSingleSheet('Precios_USD_Cabana', self::TEMPLATE_HEADERS, $rows);
        $filename = 'plantilla_precios_usd_cabana_' . now()->format('Y-m-d') . '.xlsx';

        return response($binary, 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="' . $filename . '"',
            'Cache-Control' => 'no-store, no-cache, must-revalidate',
            'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    public function previewImport(Request $request)
    {
        $request->validate([
            'file' => ['required', 'file', 'max:5120'],
        ]);

        $uploaded = $request->file('file');
        $ext = strtolower((string) $uploaded->getClientOriginalExtension());
        if ($ext !== 'xlsx') {
            throw ValidationException::withMessages([
                'file' => 'Sube un archivo Excel en formato .xlsx exportado desde la plantilla oficial.',
            ]);
        }

        $sheetRows = XlsxSpreadsheet::readFirstSheet((string) $uploaded->getRealPath());
        if ($sheetRows === []) {
            throw ValidationException::withMessages([
                'file' => 'El archivo Excel está vacío.',
            ]);
        }

        $headerRow = array_shift($sheetRows);
        $colMap = $this->resolveHeaderColumnMap($headerRow['cells']);

        // Índice de catálogo actual por SKU exacto (sensible a ceros iniciales y espacios significativos).
        $allProducts = DB::table('products')->get([
            'id',
            'sku',
            'factory_code',
            'name',
            'category',
            'cost_usd_cents',
            'retail_usd_cents',
            'wholesale_usd_cents',
            'cost_cents',
            'retail_cents',
            'wholesale_cents',
            'pricing_version',
        ]);

        $productsByExactSku = [];
        foreach ($allProducts as $prod) {
            $productsByExactSku[(string) $prod->sku] = $prod;
        }

        // Primera pasada: detectar filas vacías y SKUs duplicados dentro del archivo Excel.
        $skuFirstOccurrenceRow = [];
        $duplicateSkus = [];

        $nonEmptyRows = [];
        foreach ($sheetRows as $sheetRow) {
            $cells = $sheetRow['cells'];
            $allBlank = true;
            foreach ($cells as $c) {
                if (trim($c['raw']) !== '') {
                    $allBlank = false;
                    break;
                }
            }
            if ($allBlank) {
                continue;
            }

            // Conservar SKU como texto sin recortar ceros iniciales ni espacios significativos internos/laterales.
            $rawSku = $cells[$colMap['sku']]['raw'] ?? '';
            $excelRow = $sheetRow['excel_row'];

            if ($rawSku !== '') {
                if (isset($skuFirstOccurrenceRow[$rawSku])) {
                    $duplicateSkus[$rawSku] = true;
                } else {
                    $skuFirstOccurrenceRow[$rawSku] = $excelRow;
                }
            }

            $nonEmptyRows[] = [
                'excel_row' => $excelRow,
                'sku' => $rawSku,
                'cells' => $cells,
            ];
        }

        $ratesOverview = $this->exchangeRates->currentOverview();
        $ratesScaled = $this->exchangeRates->getScaledMap();
        $minMarginCents = $this->exchangeRates->getMinWholesaleMarginCents();

        $previewRows = [];
        $readyCount = 0;
        $unchangedCount = 0;
        $errorCount = 0;
        $duplicateRowsCount = 0;
        $missingProductsCount = 0;

        foreach ($nonEmptyRows as $entry) {
            $excelRow = $entry['excel_row'];
            $sku = $entry['sku'];
            $cells = $entry['cells'];
            $errors = [];

            if (trim($sku) === '') {
                $errors[] = 'La columna SKU está vacía.';
            } elseif (isset($duplicateSkus[$sku])) {
                $duplicateRowsCount++;
                $firstRow = $skuFirstOccurrenceRow[$sku];
                $errors[] = "SKU duplicado en el archivo Excel (primera aparición en fila {$firstRow}).";
            }

            $existing = ($sku !== '' && isset($productsByExactSku[$sku])) ? $productsByExactSku[$sku] : null;
            if (trim($sku) !== '' && $existing === null) {
                $missingProductsCount++;
                $errors[] = 'No existe ningún producto con este SKU exacto. La importación de precios no crea productos nuevos.';
            }

            $costCell = $cells[$colMap['cost_usd']] ?? ['raw' => '', 'is_numeric' => false];
            $retailCell = $cells[$colMap['retail_usd']] ?? ['raw' => '', 'is_numeric' => false];
            $wholesaleCell = $cells[$colMap['wholesale_usd']] ?? ['raw' => '', 'is_numeric' => false];

            $parsedCost = $this->parseExcelUsdCell($costCell, 'COSTO_COMPRA_USD', $errors);
            $parsedRetail = $this->parseExcelUsdCell($retailCell, 'PRECIO_PUBLICO_USD', $errors);
            $parsedWholesale = $this->parseExcelUsdCell($wholesaleCell, 'PRECIO_MAYORISTA_USD', $errors);

            $currentCostUsd = $existing && $existing->cost_usd_cents !== null ? (int) $existing->cost_usd_cents : null;
            $currentRetailUsd = $existing && $existing->retail_usd_cents !== null ? (int) $existing->retail_usd_cents : null;
            $currentWholesaleUsd = $existing && $existing->wholesale_usd_cents !== null ? (int) $existing->wholesale_usd_cents : null;

            $currentCostBs = $existing && $existing->cost_cents !== null ? (int) $existing->cost_cents : null;
            $currentRetailBs = $existing && $existing->retail_cents !== null ? (int) $existing->retail_cents : null;
            $currentWholesaleBs = $existing && $existing->wholesale_cents !== null ? (int) $existing->wholesale_cents : null;

            // Regla §9: cuando una celda está vacía se conservan los precios existentes;
            // solo se elimina un precio si el usuario solicitó explícitamente BORRAR.
            [$nextCostUsd, $nextCostBs] = $this->resolveFieldOutcome(
                'purchase',
                $parsedCost,
                $currentCostUsd,
                $currentCostBs,
                $ratesScaled['purchase'],
            );
            [$nextWholesaleUsd, $nextWholesaleBs] = $this->resolveWholesaleFieldOutcome(
                $parsedWholesale,
                $currentWholesaleUsd,
                $currentWholesaleBs,
                $ratesScaled['wholesale'],
                $nextCostBs,
                $minMarginCents,
            );
            [$nextRetailUsd, $nextRetailBs] = $this->resolveFieldOutcome(
                'retail',
                $parsedRetail,
                $currentRetailUsd,
                $currentRetailBs,
                $ratesScaled['retail'],
            );
            if ($nextRetailUsd !== null && $nextWholesaleUsd !== null) {
                $nextRetailBs = $this->pricing->applyAutomaticRetailFloor($nextRetailBs, $nextWholesaleBs);
            }

            if ($errors === []) {
                $invalid = $this->pricing->detectInvalidOrLossPriceCombination(
                    $nextCostBs,
                    $nextWholesaleBs,
                    $nextRetailBs,
                );
                if ($invalid !== null) {
                    $errors[] = $invalid['message'];
                }
            }

            $changed = $existing !== null && (
                $nextCostUsd !== $currentCostUsd
                || $nextRetailUsd !== $currentRetailUsd
                || $nextWholesaleUsd !== $currentWholesaleUsd
                || $nextCostBs !== $currentCostBs
                || $nextRetailBs !== $currentRetailBs
                || $nextWholesaleBs !== $currentWholesaleBs
            );

            if ($errors !== []) {
                $status = 'error';
                $errorCount++;
            } elseif ($changed) {
                $status = 'ready';
                $readyCount++;
            } else {
                $status = 'unchanged';
                $unchangedCount++;
            }

            $previewRows[] = [
                'excel_row' => $excelRow,
                'sku' => $sku,
                'product_id' => $existing ? (int) $existing->id : null,
                'product_name' => $existing ? $existing->name : ($cells[$colMap['name']]['raw'] ?? null),
                'expected_pricing_version' => $existing ? (int) ($existing->pricing_version ?? 1) : null,
                'status' => $status,
                'errors' => $errors,
                'cost_action' => $parsedCost['action'],
                'retail_action' => $parsedRetail['action'],
                'wholesale_action' => $parsedWholesale['action'],
                'current' => [
                    'cost_usd_cents' => $currentCostUsd,
                    'retail_usd_cents' => $currentRetailUsd,
                    'wholesale_usd_cents' => $currentWholesaleUsd,
                    'cost_cents' => $currentCostBs,
                    'retail_cents' => $currentRetailBs,
                    'wholesale_cents' => $currentWholesaleBs,
                ],
                'proposed' => [
                    'cost_usd_cents' => $nextCostUsd,
                    'retail_usd_cents' => $nextRetailUsd,
                    'wholesale_usd_cents' => $nextWholesaleUsd,
                    'cost_cents' => $nextCostBs,
                    'retail_cents' => $nextRetailBs,
                    'wholesale_cents' => $nextWholesaleBs,
                ],
            ];
        }

        return response()->json([
            'summary' => [
                'total_rows' => count($previewRows),
                'ready_to_update' => $readyCount,
                'unchanged' => $unchangedCount,
                'errors' => $errorCount,
                'duplicate_rows' => $duplicateRowsCount,
                'missing_products' => $missingProductsCount,
            ],
            'can_confirm' => $errorCount === 0 && $readyCount > 0,
            'rates' => $ratesOverview['rates'],
            'min_wholesale_margin' => $ratesOverview['min_wholesale_margin'],
            'rows' => $previewRows,
        ]);
    }

    public function confirmImport(Request $request)
    {
        $validated = $request->validate([
            'items' => 'required|array|list|min:1|max:5000',
            'items.*.product_id' => 'required|integer|min:1',
            'items.*.sku' => 'required|string|max:255',
            'items.*.expected_pricing_version' => 'required|integer|min:1',
            'items.*.cost_action' => 'required|string|in:keep,set,clear',
            'items.*.retail_action' => 'required|string|in:keep,set,clear',
            'items.*.wholesale_action' => 'required|string|in:keep,set,clear',
            'note' => ['sometimes', 'nullable', 'string', 'max:255', TextInput::plain()],
        ]);

        $rawItems = $request->input('items', []);
        $normalized = [];
        $seenIds = [];
        $seenSkus = [];

        foreach ($rawItems as $idx => $item) {
            $pid = (int) $item['product_id'];
            $sku = (string) $item['sku'];
            if (isset($seenIds[$pid]) || isset($seenSkus[$sku])) {
                throw ValidationException::withMessages([
                    "items.{$idx}.sku" => "SKU duplicado en confirmación de importación: «{$sku}».",
                ]);
            }
            $seenIds[$pid] = true;
            $seenSkus[$sku] = true;

            $costAction = (string) $item['cost_action'];
            $retailAction = (string) $item['retail_action'];
            $wholesaleAction = (string) $item['wholesale_action'];

            $costUsd = $costAction === 'set'
                ? $this->pricing->parseNullableUsdCents($item['cost_usd_cents'] ?? null, "items.{$idx}.cost_usd_cents", 'COSTO_COMPRA_USD', true)
                : null;
            $retailUsd = $retailAction === 'set'
                ? $this->pricing->parseNullableUsdCents($item['retail_usd_cents'] ?? null, "items.{$idx}.retail_usd_cents", 'PRECIO_PUBLICO_USD', true)
                : null;
            $wholesaleUsd = $wholesaleAction === 'set'
                ? $this->pricing->parseNullableUsdCents($item['wholesale_usd_cents'] ?? null, "items.{$idx}.wholesale_usd_cents", 'PRECIO_MAYORISTA_USD', true)
                : null;

            if ($costAction === 'set' && $costUsd === null) {
                throw ValidationException::withMessages(["items.{$idx}.cost_usd_cents" => 'Falta el valor COSTO_COMPRA_USD.']);
            }
            if ($retailAction === 'set' && $retailUsd === null) {
                throw ValidationException::withMessages(["items.{$idx}.retail_usd_cents" => 'Falta el valor PRECIO_PUBLICO_USD.']);
            }
            if ($wholesaleAction === 'set' && $wholesaleUsd === null) {
                throw ValidationException::withMessages(["items.{$idx}.wholesale_usd_cents" => 'Falta el valor PRECIO_MAYORISTA_USD.']);
            }

            $normalized[$pid] = [
                'product_id' => $pid,
                'sku' => $sku,
                'expected_pricing_version' => (int) $item['expected_pricing_version'],
                'cost_action' => $costAction,
                'retail_action' => $retailAction,
                'wholesale_action' => $wholesaleAction,
                'cost_usd_cents' => $costUsd,
                'retail_usd_cents' => $retailUsd,
                'wholesale_usd_cents' => $wholesaleUsd,
            ];
        }

        ksort($normalized);
        $userId = (int) $request->user()->id;
        $note = isset($validated['note']) ? TextInput::trim($validated['note']) : null;
        if ($note === '') {
            $note = null;
        }

        $result = DB::transaction(function () use ($normalized, $userId, $note) {
            $lockedRates = $this->exchangeRates->getScaledMap(true);
            $lockedMarginCents = $this->exchangeRates->getMinWholesaleMarginCents(true);
            $ids = array_keys($normalized);

            $existingRows = DB::table('products')
                ->whereIn('id', $ids)
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');

            if ($existingRows->count() !== count($ids)) {
                throw ValidationException::withMessages([
                    'items' => 'Uno o más productos no existen. La importación de precios nunca crea productos nuevos.',
                ]);
            }

            $conflicts = [];
            foreach ($normalized as $pid => $item) {
                $existing = $existingRows->get($pid);
                if ((string) $existing->sku !== $item['sku']) {
                    throw ValidationException::withMessages([
                        'items' => "El SKU del producto #{$pid} cambió desde la vista previa. Vuelve a generar la vista previa.",
                    ]);
                }
                $currentVer = (int) ($existing->pricing_version ?? 1);
                if ($currentVer !== $item['expected_pricing_version']) {
                    $conflicts[] = [
                        'product_id' => $pid,
                        'sku' => $existing->sku,
                        'name' => $existing->name,
                        'expected_pricing_version' => $item['expected_pricing_version'],
                        'current_pricing_version' => $currentVer,
                    ];
                }
            }

            if ($conflicts !== []) {
                return ['conflicts' => $conflicts];
            }

            $now = now();
            $batchId = 'xlsx-' . strtolower((string) Str::uuid());
            $audits = [];

            foreach ($normalized as $pid => $item) {
                $existing = $existingRows->get($pid);
                $oldValues = [
                    'cost_usd_cents' => $existing->cost_usd_cents === null ? null : (int) $existing->cost_usd_cents,
                    'retail_usd_cents' => $existing->retail_usd_cents === null ? null : (int) $existing->retail_usd_cents,
                    'wholesale_usd_cents' => $existing->wholesale_usd_cents === null ? null : (int) $existing->wholesale_usd_cents,
                    'cost_cents' => $existing->cost_cents === null ? null : (int) $existing->cost_cents,
                    'retail_cents' => $existing->retail_cents === null ? null : (int) $existing->retail_cents,
                    'wholesale_cents' => $existing->wholesale_cents === null ? null : (int) $existing->wholesale_cents,
                ];

                [$nextCostUsd, $nextCostBs] = $this->resolveFieldOutcome(
                    'purchase',
                    ['action' => $item['cost_action'], 'cents' => $item['cost_usd_cents']],
                    $oldValues['cost_usd_cents'],
                    $oldValues['cost_cents'],
                    $lockedRates['purchase'],
                );
                [$nextWholesaleUsd, $nextWholesaleBs] = $this->resolveWholesaleFieldOutcome(
                    ['action' => $item['wholesale_action'], 'cents' => $item['wholesale_usd_cents']],
                    $oldValues['wholesale_usd_cents'],
                    $oldValues['wholesale_cents'],
                    $lockedRates['wholesale'],
                    $nextCostBs,
                    $lockedMarginCents,
                );
                [$nextRetailUsd, $nextRetailBs] = $this->resolveFieldOutcome(
                    'retail',
                    ['action' => $item['retail_action'], 'cents' => $item['retail_usd_cents']],
                    $oldValues['retail_usd_cents'],
                    $oldValues['retail_cents'],
                    $lockedRates['retail'],
                );
                if ($nextRetailUsd !== null && $nextWholesaleUsd !== null) {
                    $nextRetailBs = $this->pricing->applyAutomaticRetailFloor($nextRetailBs, $nextWholesaleBs);
                }

                $invalidConfirm = $this->pricing->detectInvalidOrLossPriceCombination(
                    $nextCostBs,
                    $nextWholesaleBs,
                    $nextRetailBs,
                );
                if ($invalidConfirm !== null) {
                    throw ValidationException::withMessages([
                        'items' => "SKU «{$existing->sku}»: {$invalidConfirm['message']}",
                    ]);
                }

                $newValues = [
                    'cost_usd_cents' => $nextCostUsd,
                    'retail_usd_cents' => $nextRetailUsd,
                    'wholesale_usd_cents' => $nextWholesaleUsd,
                    'cost_cents' => $nextCostBs,
                    'retail_cents' => $nextRetailBs,
                    'wholesale_cents' => $nextWholesaleBs,
                ];

                if ($oldValues === $newValues) {
                    continue;
                }

                // Solo se actualizan columnas de precios y auditoría; nunca nombre, SKU, código de fábrica, categoría, fotos ni stock.
                DB::table('products')->where('id', $pid)->update([
                    'cost_usd_cents' => $newValues['cost_usd_cents'],
                    'retail_usd_cents' => $newValues['retail_usd_cents'],
                    'wholesale_usd_cents' => $newValues['wholesale_usd_cents'],
                    'cost_cents' => $newValues['cost_cents'],
                    'retail_cents' => $newValues['retail_cents'],
                    'wholesale_cents' => $newValues['wholesale_cents'],
                    'pricing_version' => ((int) ($existing->pricing_version ?? 1)) + 1,
                    'prices_updated_at' => $now,
                    'prices_updated_by_user_id' => $userId,
                    'updated_at' => $now,
                ]);

                $audits[] = [
                    'product_id' => $pid,
                    'user_id' => $userId,
                    'source' => 'excel_import',
                    'batch_id' => $batchId,
                    'old_values' => json_encode($oldValues, JSON_THROW_ON_ERROR),
                    'new_values' => json_encode($newValues, JSON_THROW_ON_ERROR),
                    'exchange_rates_snapshot' => json_encode([
                        'rates' => $lockedRates,
                        'min_wholesale_margin_cents' => $lockedMarginCents,
                        'note' => $note,
                    ], JSON_THROW_ON_ERROR),
                    'created_at' => $now,
                ];
            }

            foreach (array_chunk($audits, 200) as $chunk) {
                DB::table('product_price_audits')->insert($chunk);
            }

            return [
                'batch_id' => $batchId,
                'updated_count' => count($audits),
            ];
        }, 3);

        if (isset($result['conflicts'])) {
            return response()->json([
                'code' => 'CONCURRENT_MODIFICATION',
                'message' => 'Uno o más productos cambiaron mientras revisabas el archivo Excel. Vuelve a generar la vista previa.',
                'conflicts' => $result['conflicts'],
            ], 409);
        }

        return response()->json($result);
    }

    /**
     * @param  list<array{raw:string,is_numeric:bool}>  $headerCells
     * @return array{sku:int,name:int,cost_usd:int,retail_usd:int,wholesale_usd:int}
     */
    private function resolveHeaderColumnMap(array $headerCells): array
    {
        $normalized = [];
        foreach ($headerCells as $idx => $cell) {
            $key = strtoupper(trim(preg_replace('/\s+/u', '_', $cell['raw']) ?? ''));
            $key = strtr($key, ['Á' => 'A', 'É' => 'E', 'Í' => 'I', 'Ó' => 'O', 'Ú' => 'U']);
            $normalized[$key] = $idx;
        }

        $skuCol = $normalized['SKU'] ?? null;
        $costCol = $normalized['COSTO_COMPRA_USD'] ?? null;
        $retailCol = $normalized['PRECIO_PUBLICO_USD'] ?? null;
        $wholesaleCol = $normalized['PRECIO_MAYORISTA_USD'] ?? null;

        if ($skuCol === null || $costCol === null || $retailCol === null || $wholesaleCol === null) {
            throw ValidationException::withMessages([
                'file' => 'El archivo Excel debe incluir las columnas obligatorias: SKU, COSTO_COMPRA_USD, PRECIO_PUBLICO_USD y PRECIO_MAYORISTA_USD.',
            ]);
        }

        return [
            'sku' => $skuCol,
            'name' => $normalized['NOMBRE_DEL_PRODUCTO'] ?? $normalized['NOMBRE_PRODUCTO'] ?? 2,
            'cost_usd' => $costCol,
            'retail_usd' => $retailCol,
            'wholesale_usd' => $wholesaleCol,
        ];
    }

    /**
     * @param  array{raw:string,is_numeric:bool}  $cell
     * @param  list<string>  $errors
     * @return array{action:'keep'|'set'|'clear',cents:int|null}
     */
    private function parseExcelUsdCell(array $cell, string $columnLabel, array &$errors): array
    {
        $raw = trim($cell['raw']);
        if ($raw === '') {
            return ['action' => 'keep', 'cents' => null];
        }

        if (mb_strtoupper($raw, 'UTF-8') === self::EXPLICIT_CLEAR_TOKEN) {
            return ['action' => 'clear', 'cents' => null];
        }

        // Si Excel guardó una representación IEEE-754 como "9.1999999999999993" en <v>, normalizar a 6 decimales y verificar que tenga <= 2 decimales reales.
        $candidate = $raw;
        if ($cell['is_numeric'] && preg_match('/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/', $raw) === 1) {
            $formatted6 = number_format((float) $raw, 6, '.', '');
            if (str_ends_with($formatted6, '0000')) {
                $candidate = substr($formatted6, 0, -4);
            } else {
                $errors[] = "{$columnLabel}: «{$raw}» tiene más de 2 decimales.";
                return ['action' => 'keep', 'cents' => null];
            }
        }

        $candidate = preg_replace('/^(?:usd|\$)\s*/i', '', $candidate) ?? $candidate;
        $candidate = trim($candidate);

        if (str_starts_with($candidate, '-')) {
            $errors[] = "{$columnLabel}: no se permiten valores negativos («{$raw}»).";
            return ['action' => 'keep', 'cents' => null];
        }

        if (!preg_match('/^\d{1,8}(?:[.,]\d{1,2})?$/', $candidate)) {
            $errors[] = "{$columnLabel}: formato numérico inválido («{$raw}»). Usa números positivos con hasta 2 decimales o «BORRAR» para limpiar.";
            return ['action' => 'keep', 'cents' => null];
        }

        $normalized = str_replace(',', '.', $candidate);
        $parts = explode('.', $normalized, 2);
        $cents = ((int) $parts[0]) * 100 + (int) str_pad($parts[1] ?? '', 2, '0', STR_PAD_RIGHT);

        if ($cents === 0) {
            $errors[] = "{$columnLabel}: el precio no puede ser 0. Deja la celda vacía para conservar el precio actual o escribe «BORRAR» para eliminarlo.";
            return ['action' => 'keep', 'cents' => null];
        }

        if ($cents > UsdPricingService::MAX_USD_CENTS) {
            $errors[] = "{$columnLabel}: el valor supera el máximo permitido.";
            return ['action' => 'keep', 'cents' => null];
        }

        return ['action' => 'set', 'cents' => $cents];
    }

    /**
     * @param  array{action:string,cents:int|null}  $parsed
     * @return array{0:int|null,1:int|null}
     */
    private function resolveFieldOutcome(
        string $rateType,
        array $parsed,
        ?int $currentUsd,
        ?int $currentBs,
        int $rateScaled,
    ): array {
        if ($parsed['action'] === 'clear') {
            return [null, null];
        }
        if ($parsed['action'] === 'set' && $parsed['cents'] !== null) {
            $usd = (int) $parsed['cents'];
            $bs = $this->pricing->calculateForRateType($rateType, $usd, $rateScaled);
            return [$usd, $bs];
        }
        // 'keep': conserva tanto el USD actual como el Bs actual (o recalcula Bs si ya tenía USD).
        if ($currentUsd !== null) {
            return [$currentUsd, $this->pricing->calculateForRateType($rateType, $currentUsd, $rateScaled)];
        }
        return [null, $currentBs];
    }

    /**
     * @param  array{action:string,cents:int|null}  $parsed
     * @return array{0:int|null,1:int|null}
     */
    private function resolveWholesaleFieldOutcome(
        array $parsed,
        ?int $currentUsd,
        ?int $currentBs,
        int $wholesaleRateScaled,
        ?int $nextCostBs,
        int $minMarginCents,
    ): array {
        if ($parsed['action'] === 'clear') {
            return [null, null];
        }
        if ($parsed['action'] === 'set' && $parsed['cents'] !== null) {
            $usd = (int) $parsed['cents'];
            $bs = $this->pricing->calculateWholesaleBsCents($usd, $wholesaleRateScaled, $nextCostBs, $minMarginCents);
            return [$usd, $bs];
        }
        if ($currentUsd !== null) {
            return [
                $currentUsd,
                $this->pricing->calculateWholesaleBsCents($currentUsd, $wholesaleRateScaled, $nextCostBs, $minMarginCents),
            ];
        }
        return [null, $currentBs];
    }
}
