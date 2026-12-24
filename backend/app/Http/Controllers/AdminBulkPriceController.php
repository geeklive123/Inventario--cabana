<?php

namespace App\Http\Controllers;

use App\Services\ExchangeRateService;
use App\Services\ProductSearch;
use App\Services\UsdPricingService;
use App\Support\TextInput;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

class AdminBulkPriceController extends Controller
{
    public function __construct(
        private readonly ExchangeRateService $exchangeRates = new ExchangeRateService(),
        private readonly UsdPricingService $pricing = new UsdPricingService(),
    ) {}

    private function applyUnpricedCondition(Builder $q): void
    {
        $q->whereNull('products.cost_usd_cents')
            ->whereNull('products.retail_usd_cents')
            ->whereNull('products.wholesale_usd_cents')
            ->whereNull('products.cost_cents')
            ->whereNull('products.retail_cents')
            ->whereNull('products.wholesale_cents');
    }

    private function applyConfiguredCondition(Builder $q): void
    {
        $q->where(function (Builder $outer) {
            $outer->where(function (Builder $usd) {
                $usd->where(fn (Builder $q) => $q->whereNotNull('products.cost_usd_cents')
                    ->orWhereNotNull('products.retail_usd_cents')
                    ->orWhereNotNull('products.wholesale_usd_cents'))
                    // whereNotNull explícito: con NULL > 0 el producto tampoco saldría en «incompletos».
                    ->whereNotNull('products.cost_cents')->where('products.cost_cents', '>', 0)
                    ->whereNotNull('products.retail_cents')->where('products.retail_cents', '>', 0)
                    ->whereNotNull('products.wholesale_cents')->where('products.wholesale_cents', '>', 0);
            })->orWhere(function (Builder $legacy) {
                $legacy->whereNull('products.cost_usd_cents')
                    ->whereNull('products.retail_usd_cents')
                    ->whereNull('products.wholesale_usd_cents')
                    ->whereNotNull('products.cost_cents')
                    ->whereNotNull('products.retail_cents')
                    ->where('products.retail_cents', '>', 0)
                    ->whereNotNull('products.wholesale_cents')
                    ->where('products.wholesale_cents', '>', 0);
            });
        });
    }

    private function applyPriceStatusFilter(Builder $query, string $status): void
    {
        if ($status === 'unpriced') {
            $this->applyUnpricedCondition($query);
            return;
        }
        if ($status === 'configured') {
            $this->applyConfiguredCondition($query);
            return;
        }
        if ($status === 'incomplete') {
            $query->whereNot(fn (Builder $q) => $this->applyUnpricedCondition($q))
                ->whereNot(fn (Builder $q) => $this->applyConfiguredCondition($q));
        }
    }

    private static function escapeLike(string $term): string
    {
        return '%' . str_replace(['!', '%', '_'], ['!!', '!%', '!_'], $term) . '%';
    }

    private function mapRow(object $p): array
    {
        return [
            'id' => (int) $p->id,
            'sku' => $p->sku,
            'factory_code' => $p->factory_code,
            'name' => $p->name,
            'category' => $p->category,
            'brand' => $p->brand,
            'image_urls' => $p->image_urls === null ? [] : json_decode($p->image_urls, true, 512, JSON_THROW_ON_ERROR),
            'active' => (bool) $p->active,
            'cost_usd_cents' => $p->cost_usd_cents === null ? null : (int) $p->cost_usd_cents,
            'retail_usd_cents' => $p->retail_usd_cents === null ? null : (int) $p->retail_usd_cents,
            'wholesale_usd_cents' => $p->wholesale_usd_cents === null ? null : (int) $p->wholesale_usd_cents,
            'cost_cents' => $p->cost_cents === null ? null : (int) $p->cost_cents,
            'retail_cents' => $p->retail_cents === null ? null : (int) $p->retail_cents,
            'wholesale_cents' => $p->wholesale_cents === null ? null : (int) $p->wholesale_cents,
            'pricing_version' => (int) ($p->pricing_version ?? 1),
            'usd_linked' => $this->pricing->isUsdLinked($p),
            'price_status' => $this->pricing->resolvePriceStatus($p),
            'prices_updated_at' => $p->prices_updated_at ?? null,
        ];
    }

    public function index(Request $request, ProductSearch $search)
    {
        $params = $request->validate([
            'name' => 'sometimes|nullable|string|max:255',
            'sku' => 'sometimes|nullable|string|max:255',
            'factory_code' => 'sometimes|nullable|string|max:255',
            'category' => 'sometimes|nullable|string|max:255',
            'price_status' => 'sometimes|nullable|string|in:all,unpriced,incomplete,configured',
            'page' => 'sometimes|integer|min:1|max:10000',
            'per_page' => 'sometimes|integer|in:20,50,100',
        ]);

        $query = DB::table('products');

        $search->apply($query, $params['name'] ?? null, ranked: true, nameOnly: true);
        if (isset($params['sku']) && $params['sku'] !== '') {
            $pattern = self::escapeLike($params['sku']);
            $query->where(fn ($q) => $q->whereRaw("products.sku LIKE ? ESCAPE '!'", [$pattern])
                ->orWhereExists(\App\Services\ProductBarcodes::matching($pattern)));
        }
        if (!empty($params['factory_code'])) {
            $query->whereRaw("products.factory_code LIKE ? ESCAPE '!'", [self::escapeLike(trim($params['factory_code']))]);
        }
        if (!empty($params['category'])) {
            $query->where('products.category', trim($params['category']));
        }

        $status = $params['price_status'] ?? 'all';
        $this->applyPriceStatusFilter($query, $status);

        $perPage = (int) ($params['per_page'] ?? 50);
        $page = (int) ($params['page'] ?? 1);

        $paginator = $query
            ->orderBy('products.name')
            ->orderBy('products.id')
            ->paginate($perPage, ['products.*'], 'page', $page);
        $paginator->appends($request->query());
        $paginator->setCollection($paginator->getCollection()->map(fn ($p) => $this->mapRow($p)));

        $categories = DB::table('products')
            ->whereNotNull('category')
            ->where('category', '<>', '')
            ->distinct()
            ->orderBy('category')
            ->pluck('category')
            ->values()
            ->all();

        $totalAll = (int) DB::table('products')->count();
        $unpricedCount = (int) DB::table('products')->tap(fn ($q) => $this->applyUnpricedCondition($q))->count();
        $configuredCount = (int) DB::table('products')->tap(fn ($q) => $this->applyConfiguredCondition($q))->count();
        $incompleteCount = max(0, $totalAll - $unpricedCount - $configuredCount);

        $overview = $this->exchangeRates->currentOverview();

        return response()->json([
            'products' => $paginator,
            'categories' => $categories,
            'rates' => $overview['rates'],
            'min_wholesale_margin' => $overview['min_wholesale_margin'],
            'status_counts' => [
                'all' => $totalAll,
                'unpriced' => $unpricedCount,
                'incomplete' => $incompleteCount,
                'configured' => $configuredCount,
            ],
        ]);
    }

    public function bulkUpdate(Request $request)
    {
        $validated = $request->validate([
            'items' => 'required|array|list|min:1|max:1000',
            'items.*.product_id' => 'required|integer|min:1',
            'items.*.expected_pricing_version' => 'required|integer|min:1',
            'note' => ['sometimes', 'nullable', 'string', 'max:255', TextInput::plain()],
        ]);

        $rawItems = $request->input('items', []);
        $seenIds = [];
        $normalizedItems = [];
        $rowErrors = [];

        $rates = $this->exchangeRates->getScaledMap();
        $minMarginCents = $this->exchangeRates->getMinWholesaleMarginCents();

        foreach ($rawItems as $idx => $item) {
            $productId = (int) ($item['product_id'] ?? 0);
            if (isset($seenIds[$productId])) {
                $rowErrors["items.{$idx}.product_id"] = ['El producto aparece duplicado en el lote enviado.'];
                continue;
            }
            $seenIds[$productId] = true;

            try {
                $costUsd = $this->pricing->parseNullableUsdCents(
                    $item['cost_usd_cents'] ?? null,
                    "items.{$idx}.cost_usd_cents",
                    'Costo de compra USD',
                    true,
                );
                $retailUsd = $this->pricing->parseNullableUsdCents(
                    $item['retail_usd_cents'] ?? null,
                    "items.{$idx}.retail_usd_cents",
                    'Precio público USD',
                    true,
                );
                $wholesaleUsd = $this->pricing->parseNullableUsdCents(
                    $item['wholesale_usd_cents'] ?? null,
                    "items.{$idx}.wholesale_usd_cents",
                    'Precio mayorista USD',
                    true,
                );

                $fixed = $this->pricing->parseFixedBsCents($item, "items.{$idx}.");
                if ($fixed['cost'] !== null) $costUsd = null;
                if ($fixed['retail'] !== null) $retailUsd = null;
                if ($fixed['wholesale'] !== null) $wholesaleUsd = null;

                $bs = $this->pricing->calculateProductBsPrices($costUsd, $retailUsd, $wholesaleUsd, $rates, $minMarginCents, $fixed);
                $invalid = $this->pricing->detectInvalidOrLossPriceCombination(
                    $bs['cost_cents'],
                    $bs['wholesale_cents'],
                    $bs['retail_cents'],
                    $fixed,
                );
                if ($invalid !== null) {
                    $rowErrors["items.{$idx}.{$invalid['field']}"] = [
                        $invalid['message'],
                    ];
                    continue;
                }

                $normalizedItems[$productId] = [
                    'index' => $idx,
                    'product_id' => $productId,
                    'expected_pricing_version' => (int) $item['expected_pricing_version'],
                    'cost_usd_cents' => $costUsd,
                    'retail_usd_cents' => $retailUsd,
                    'wholesale_usd_cents' => $wholesaleUsd,
                    'fixed' => $fixed,
                ];
            } catch (ValidationException $e) {
                foreach ($e->errors() as $k => $msgs) {
                    $rowErrors[$k] = $msgs;
                }
            }
        }

        if ($rowErrors !== []) {
            throw ValidationException::withMessages($rowErrors);
        }

        ksort($normalizedItems);
        $note = isset($validated['note']) ? TextInput::trim($validated['note']) : null;
        if ($note === '') {
            $note = null;
        }
        $userId = (int) $request->user()->id;

        $result = DB::transaction(function () use ($normalizedItems, $userId, $note) {
            $lockedRates = $this->exchangeRates->getScaledMap(true);
            $lockedMarginCents = $this->exchangeRates->getMinWholesaleMarginCents(true);
            $productIds = array_keys($normalizedItems);

            $existingRows = DB::table('products')
                ->whereIn('id', $productIds)
                ->orderBy('id')
                ->lockForUpdate()
                ->get()
                ->keyBy('id');

            if ($existingRows->count() !== count($productIds)) {
                $missing = array_values(array_diff($productIds, $existingRows->keys()->map(fn ($id) => (int) $id)->all()));
                throw ValidationException::withMessages([
                    'items' => ['Uno o más productos ya no existen en el catálogo (IDs: ' . implode(', ', $missing) . ').'],
                ]);
            }

            $conflicts = [];
            foreach ($normalizedItems as $productId => $item) {
                $existing = $existingRows->get($productId);
                $currentVersion = (int) ($existing->pricing_version ?? 1);
                if ($currentVersion !== $item['expected_pricing_version']) {
                    $conflicts[] = [
                        'product_id' => $productId,
                        'sku' => $existing->sku,
                        'name' => $existing->name,
                        'expected_pricing_version' => $item['expected_pricing_version'],
                        'current_pricing_version' => $currentVersion,
                        'current_product' => $this->mapRow($existing),
                    ];
                }
            }

            if ($conflicts !== []) {
                return ['conflicts' => $conflicts];
            }

            $now = now();
            $batchId = 'bulk-' . strtolower((string) Str::uuid());
            $updatedRows = [];
            $audits = [];

            foreach ($normalizedItems as $productId => $item) {
                $existing = $existingRows->get($productId);
                $bs = $this->pricing->calculateProductBsPrices(
                    $item['cost_usd_cents'],
                    $item['retail_usd_cents'],
                    $item['wholesale_usd_cents'],
                    $lockedRates,
                    $lockedMarginCents,
                    $item['fixed'],
                );

                $invalidLocked = $this->pricing->detectInvalidOrLossPriceCombination(
                    $bs['cost_cents'],
                    $bs['wholesale_cents'],
                    $bs['retail_cents'],
                    $item['fixed'],
                );
                if ($invalidLocked !== null) {
                    throw ValidationException::withMessages([
                        'items' => ["SKU «{$existing->sku}»: {$invalidLocked['message']}"],
                    ]);
                }

                $oldValues = [
                    'cost_usd_cents' => $existing->cost_usd_cents === null ? null : (int) $existing->cost_usd_cents,
                    'retail_usd_cents' => $existing->retail_usd_cents === null ? null : (int) $existing->retail_usd_cents,
                    'wholesale_usd_cents' => $existing->wholesale_usd_cents === null ? null : (int) $existing->wholesale_usd_cents,
                    'cost_cents' => $existing->cost_cents === null ? null : (int) $existing->cost_cents,
                    'retail_cents' => $existing->retail_cents === null ? null : (int) $existing->retail_cents,
                    'wholesale_cents' => $existing->wholesale_cents === null ? null : (int) $existing->wholesale_cents,
                ];
                $newValues = [
                    'cost_usd_cents' => $item['cost_usd_cents'],
                    'retail_usd_cents' => $item['retail_usd_cents'],
                    'wholesale_usd_cents' => $item['wholesale_usd_cents'],
                    'cost_cents' => $bs['cost_cents'],
                    'retail_cents' => $bs['retail_cents'],
                    'wholesale_cents' => $bs['wholesale_cents'],
                ];

                if ($oldValues === $newValues) {
                    $updatedRows[] = $this->mapRow($existing);
                    continue;
                }

                $nextVersion = ((int) ($existing->pricing_version ?? 1)) + 1;
                DB::table('products')->where('id', $productId)->update([
                    'cost_usd_cents' => $newValues['cost_usd_cents'],
                    'retail_usd_cents' => $newValues['retail_usd_cents'],
                    'wholesale_usd_cents' => $newValues['wholesale_usd_cents'],
                    'cost_cents' => $newValues['cost_cents'],
                    'retail_cents' => $newValues['retail_cents'],
                    'wholesale_cents' => $newValues['wholesale_cents'],
                    'pricing_version' => $nextVersion,
                    'prices_updated_at' => $now,
                    'prices_updated_by_user_id' => $userId,
                    'updated_at' => $now,
                ]);

                $audits[] = [
                    'product_id' => $productId,
                    'user_id' => $userId,
                    'source' => 'bulk_grid',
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

                $fresh = DB::table('products')->where('id', $productId)->first();
                $updatedRows[] = $this->mapRow($fresh);
            }

            foreach (array_chunk($audits, 200) as $chunk) {
                DB::table('product_price_audits')->insert($chunk);
            }

            return [
                'batch_id' => $batchId,
                'updated_count' => count($audits),
                'products' => $updatedRows,
            ];
        }, 3);

        if (isset($result['conflicts'])) {
            return response()->json([
                'code' => 'CONCURRENT_MODIFICATION',
                'message' => 'Uno o más productos fueron modificados por otro administrador mientras editabas la planilla. Revisa los conflictos antes de guardar.',
                'conflicts' => $result['conflicts'],
            ], 409);
        }

        return response()->json($result);
    }

    public function audits(Request $request)
    {
        $params = $request->validate([
            'sku' => 'sometimes|nullable|string|max:255',
            'source' => 'sometimes|nullable|string|in:all,individual,bulk_grid,excel_import,exchange_rate,pos_quick',
            'page' => 'sometimes|integer|min:1|max:10000',
            'per_page' => 'sometimes|integer|min:1|max:100',
        ]);

        $query = DB::table('product_price_audits')
            ->join('products', 'product_price_audits.product_id', '=', 'products.id')
            ->leftJoin('users', 'product_price_audits.user_id', '=', 'users.id');

        if (isset($params['sku']) && $params['sku'] !== '') {
            $pattern = self::escapeLike($params['sku']);
            $query->where(fn ($q) => $q->whereRaw("products.sku LIKE ? ESCAPE '!'", [$pattern])
                ->orWhereExists(\App\Services\ProductBarcodes::matching($pattern)));
        }
        if (!empty($params['source']) && $params['source'] !== 'all') {
            $query->where('product_price_audits.source', $params['source']);
        }

        $page = $query
            ->orderByDesc('product_price_audits.id')
            ->paginate(
                (int) ($params['per_page'] ?? 25),
                [
                    'product_price_audits.id',
                    'product_price_audits.product_id',
                    'products.sku',
                    'products.name as product_name',
                    'product_price_audits.user_id',
                    'users.name as user_name',
                    'product_price_audits.source',
                    'product_price_audits.batch_id',
                    'product_price_audits.old_values',
                    'product_price_audits.new_values',
                    'product_price_audits.exchange_rates_snapshot',
                    'product_price_audits.created_at',
                ],
                'page',
                (int) ($params['page'] ?? 1),
            );

        $page->appends($request->query());
        $page->getCollection()->transform(function ($row) {
            return [
                'id' => (int) $row->id,
                'product_id' => (int) $row->product_id,
                'sku' => $row->sku,
                'product_name' => $row->product_name,
                'user_id' => $row->user_id === null ? null : (int) $row->user_id,
                'user_name' => $row->user_name ?? 'Sistema',
                'source' => $row->source,
                'batch_id' => $row->batch_id,
                'old_values' => json_decode((string) $row->old_values, true, 512, JSON_THROW_ON_ERROR),
                'new_values' => json_decode((string) $row->new_values, true, 512, JSON_THROW_ON_ERROR),
                'exchange_rates_snapshot' => $row->exchange_rates_snapshot === null
                    ? null
                    : json_decode((string) $row->exchange_rates_snapshot, true, 512, JSON_THROW_ON_ERROR),
                'created_at' => $row->created_at,
            ];
        });

        return response()->json($page);
    }
}
