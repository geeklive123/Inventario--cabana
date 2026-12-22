<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\AuditLog;
use App\Services\ExchangeRateService;
use App\Services\PosQuickPriceGate;
use App\Services\PosService;
use App\Services\RoleSections;
use App\Services\UsdPricingService;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class PosQuickPriceController extends Controller
{
    /**
     * Campos prohibidos desde caja: la cajera solo puede introducir el valor unitario en USD.
     */
    private const FORBIDDEN_OVERRIDE_FIELDS = [
        'cost_cents',
        'retail_cents',
        'wholesale_cents',
        'cost_fixed_cents',
        'retail_fixed_cents',
        'wholesale_fixed_cents',
        'cost_usd_cents',
        'retail_usd_cents',
        'wholesale_usd_cents',
        'pricing_mode',
        'wholesale_min_units',
        'purchase_rate',
        'retail_rate',
        'wholesale_rate',
        'rates',
        'min_wholesale_margin',
        'min_wholesale_margin_bs',
        'min_wholesale_margin_cents',
    ];

    public function __construct(
        private readonly ExchangeRateService $exchangeRates = new ExchangeRateService(),
        private readonly UsdPricingService $pricing = new UsdPricingService(),
        private readonly RoleSections $roleSections = new RoleSections(),
        private readonly PosQuickPriceGate $gate = new PosQuickPriceGate(),
    ) {}

    public function showSetting()
    {
        return response()->json($this->gate->status());
    }

    public function updateSetting(Request $request)
    {
        $data = $request->validate([
            'enabled' => 'required|boolean:strict',
        ]);

        return response()->json(
            $this->gate->setEnabled((bool) $data['enabled'], (int) $request->user()->id),
        );
    }

    public function preview(Request $request)
    {
        $this->ensureGloballyEnabled();
        $this->rejectForbiddenFields($request);

        $rawUsd = $request->query('unit_usd_cents', $request->query('unit_usd'));
        if (is_string($rawUsd) && $request->has('unit_usd_cents') && preg_match('/^\d{1,9}$/', trim($rawUsd)) === 1) {
            $rawUsd = (int) trim($rawUsd);
        }

        $unitUsdCents = $this->parsePositiveUnitUsd($rawUsd);
        $rates = $this->exchangeRates->getScaledMap();
        $minMargin = $this->exchangeRates->getMinWholesaleMarginCents();
        $calculated = $this->calculateFromUnitUsd($unitUsdCents, $rates, $minMargin);

        $canSeeCost = $this->canSeeCost($request->user());
        $response = [
            'unit_usd_cents' => $unitUsdCents,
            'unit_usd_decimal' => UsdPricingService::formatUsdCents($unitUsdCents),
            'retail_cents' => $calculated['retail_cents'],
            'wholesale_cents' => $calculated['wholesale_cents'],
            'retail_rate_decimal' => ExchangeRateService::formatScaled($rates['retail']),
            'wholesale_rate_decimal' => ExchangeRateService::formatScaled($rates['wholesale']),
        ];

        if ($canSeeCost) {
            $response['cost_cents'] = $calculated['cost_cents'];
            $response['purchase_rate_decimal'] = ExchangeRateService::formatScaled($rates['purchase']);
        }

        return response()->json($response);
    }

    public function assign(Request $request, int $product)
    {
        $this->ensureGloballyEnabled();
        $this->rejectForbiddenFields($request);

        $validated = $request->validate([
            'branch_id' => 'required|integer|min:1',
            'session_id' => 'sometimes|nullable|integer|min:1',
        ]);

        $user = $request->user();
        $userId = (int) $user->id;
        $branchId = (int) $validated['branch_id'];

        abort_unless(
            DB::table('branch_user')->where('user_id', $userId)->where('branch_id', $branchId)->exists(),
            403,
            'No tienes acceso a esta sucursal.',
        );

        $rawUsd = $request->has('unit_usd_cents')
            ? $request->input('unit_usd_cents')
            : $request->input('unit_usd');
        $unitUsdCents = $this->parsePositiveUnitUsd($rawUsd);

        [$sessionId, $registerId, $registerName] = $this->resolveRegisterContext(
            $userId,
            $branchId,
            isset($validated['session_id']) ? (int) $validated['session_id'] : null,
        );

        $canSeeCost = $this->canSeeCost($user);

        $outcome = DB::transaction(function () use (
            $product,
            $userId,
            $branchId,
            $unitUsdCents,
            $sessionId,
            $registerId,
            $registerName,
            $canSeeCost,
        ) {
            $this->ensureGloballyEnabled();
            $rates = $this->exchangeRates->getScaledMap(true);
            $minMargin = $this->exchangeRates->getMinWholesaleMarginCents(true);

            $existing = DB::table('products')->where('id', $product)->lockForUpdate()->first();
            abort_unless($existing && (bool) $existing->active, 404, 'El producto no está disponible.');

            $status = $this->pricing->resolvePriceStatus($existing);
            if ($status !== 'unpriced') {
                if ($status === 'configured') {
                    return [
                        'conflict' => true,
                        'code' => 'ALREADY_PRICED',
                        'message' => 'Este producto ya recibió precios desde otra caja o administración. No se sobrescribieron los valores vigentes.',
                        'product' => $this->formatBranchProduct($existing, $branchId, $canSeeCost),
                    ];
                }

                return [
                    'conflict' => true,
                    'code' => 'PARTIAL_PRICE_LOCKED',
                    'message' => 'Este producto tiene una configuración parcial de precios. Solo administración puede completarla desde Productos.',
                    'product' => $this->formatBranchProduct($existing, $branchId, $canSeeCost),
                ];
            }

            $calculated = $this->calculateFromUnitUsd($unitUsdCents, $rates, $minMargin);
            $now = now();

            $oldPrices = [
                'cost_usd_cents' => $existing->cost_usd_cents === null ? null : (int) $existing->cost_usd_cents,
                'retail_usd_cents' => $existing->retail_usd_cents === null ? null : (int) $existing->retail_usd_cents,
                'wholesale_usd_cents' => $existing->wholesale_usd_cents === null ? null : (int) $existing->wholesale_usd_cents,
                'cost_cents' => $existing->cost_cents === null ? null : (int) $existing->cost_cents,
                'retail_cents' => $existing->retail_cents === null ? null : (int) $existing->retail_cents,
                'wholesale_cents' => $existing->wholesale_cents === null ? null : (int) $existing->wholesale_cents,
            ];

            $newPrices = [
                'cost_usd_cents' => $unitUsdCents,
                'retail_usd_cents' => $unitUsdCents,
                'wholesale_usd_cents' => $unitUsdCents,
                'cost_cents' => $calculated['cost_cents'],
                'retail_cents' => $calculated['retail_cents'],
                'wholesale_cents' => $calculated['wholesale_cents'],
            ];

            DB::table('products')->where('id', $product)->update($newPrices + [
                'pricing_version' => ((int) ($existing->pricing_version ?? 1)) + 1,
                'prices_updated_at' => $now,
                'prices_updated_by_user_id' => $userId,
                'updated_at' => $now,
            ]);

            $updated = DB::table('products')->where('id', $product)->first();

            DB::table('product_price_audits')->insert([
                'product_id' => $product,
                'user_id' => $userId,
                'source' => 'pos_quick',
                'batch_id' => null,
                'old_values' => json_encode($oldPrices, JSON_THROW_ON_ERROR),
                'new_values' => json_encode($newPrices, JSON_THROW_ON_ERROR),
                'exchange_rates_snapshot' => json_encode(array_filter([
                    'purchase' => $rates['purchase'],
                    'retail' => $rates['retail'],
                    'wholesale' => $rates['wholesale'],
                    'min_wholesale_margin_cents' => $minMargin,
                    'branch_id' => $branchId,
                    'register_id' => $registerId,
                    'register_name' => $registerName,
                    'session_id' => $sessionId,
                ], fn ($v) => $v !== null), JSON_THROW_ON_ERROR),
                'created_at' => $now,
            ]);

            $changes = AuditLog::diff(
                $oldPrices,
                $newPrices,
                ['cost_usd_cents', 'retail_usd_cents', 'wholesale_usd_cents', 'cost_cents', 'retail_cents', 'wholesale_cents'],
            );

            AuditLog::record(
                'product.pos_price_assigned',
                ['type' => 'product', 'id' => $product, 'label' => $updated->name . ' (' . $updated->sku . ')'],
                $changes,
                array_filter([
                    'unit_usd_cents' => $unitUsdCents,
                    'register_id' => $registerId,
                    'register' => $registerName,
                    'session_id' => $sessionId,
                ], fn ($v) => $v !== null),
                $branchId,
                $userId,
            );

            return [
                'conflict' => false,
                'product' => $this->formatBranchProduct($updated, $branchId, $canSeeCost),
            ];
        }, 3);

        if ($outcome['conflict']) {
            return response()->json([
                'code' => $outcome['code'],
                'message' => $outcome['message'],
                'product' => $outcome['product'],
            ], 409);
        }

        return response()->json([
            'product' => $outcome['product'],
        ]);
    }

    private function ensureGloballyEnabled(): void
    {
        abort_unless(
            $this->gate->isEnabled(),
            403,
            'La asignación rápida de precios desde POS está desactivada globalmente por administración.',
        );
    }

    private function rejectForbiddenFields(Request $request): void
    {
        $all = $request->all();
        $errors = [];
        foreach (self::FORBIDDEN_OVERRIDE_FIELDS as $field) {
            if (array_key_exists($field, $all)) {
                $errors[$field] = 'Desde el punto de venta solo se puede introducir el precio unitario en USD.';
            }
        }
        if ($errors !== []) {
            throw ValidationException::withMessages($errors);
        }
    }

    private function parsePositiveUnitUsd(mixed $rawUsd): int
    {
        $field = request()->has('unit_usd_cents') ? 'unit_usd_cents' : 'unit_usd';
        $cents = $this->pricing->parseNullableUsdCents(
            $rawUsd,
            $field,
            'El precio unitario USD',
            true,
        );
        if ($cents === null) {
            throw ValidationException::withMessages([
                $field => 'Ingresa el precio unitario en USD.',
            ]);
        }

        return $cents;
    }

    /**
     * @param  array{purchase:int,retail:int,wholesale:int}  $rates
     * @return array{cost_cents:int,retail_cents:int,wholesale_cents:int}
     */
    private function calculateFromUnitUsd(int $unitUsdCents, array $rates, int $minMarginCents): array
    {
        $calculated = $this->pricing->calculateProductBsPrices(
            $unitUsdCents,
            $unitUsdCents,
            $unitUsdCents,
            $rates,
            $minMarginCents,
        );

        if (
            $calculated['retail_cents'] !== null
            && $calculated['wholesale_cents'] !== null
            && $calculated['wholesale_cents'] > $calculated['retail_cents']
        ) {
            throw ValidationException::withMessages([
                'unit_usd' => 'El Precio mayorista calculado en Bs supera al Precio público en Bs. Solicita a administración revisar los tipos de cambio.',
            ]);
        }

        return [
            'cost_cents' => (int) $calculated['cost_cents'],
            'retail_cents' => (int) $calculated['retail_cents'],
            'wholesale_cents' => (int) $calculated['wholesale_cents'],
        ];
    }

    private function canSeeCost(?User $user): bool
    {
        if ($user === null) {
            return false;
        }

        return $user->role === 'admin' || $this->roleSections->userAllows($user, 'edit-prices');
    }

    /**
     * @return array{0:?int,1:?int,2:?string}
     */
    private function resolveRegisterContext(int $userId, int $branchId, ?int $requestedSessionId): array
    {
        if ($requestedSessionId !== null) {
            $session = DB::table('register_sessions')
                ->join('registers', 'registers.id', '=', 'register_sessions.register_id')
                ->where('register_sessions.id', $requestedSessionId)
                ->select(
                    'register_sessions.id as session_id',
                    'register_sessions.user_id',
                    'register_sessions.closed_at',
                    'registers.id as register_id',
                    'registers.branch_id',
                    'registers.name as register_name',
                )
                ->first();

            if (
                !$session
                || (int) $session->user_id !== $userId
                || (int) $session->branch_id !== $branchId
                || $session->closed_at !== null
            ) {
                throw ValidationException::withMessages([
                    'session_id' => 'La sesión de caja indicada no está abierta para tu usuario en esta sucursal.',
                ]);
            }

            return [(int) $session->session_id, (int) $session->register_id, (string) $session->register_name];
        }

        $openSession = DB::table('register_sessions')
            ->join('registers', 'registers.id', '=', 'register_sessions.register_id')
            ->where('register_sessions.user_id', $userId)
            ->where('registers.branch_id', $branchId)
            ->whereNull('register_sessions.closed_at')
            ->orderByDesc('register_sessions.id')
            ->select(
                'register_sessions.id as session_id',
                'registers.id as register_id',
                'registers.name as register_name',
            )
            ->first();

        if (!$openSession) {
            return [null, null, null];
        }

        return [(int) $openSession->session_id, (int) $openSession->register_id, (string) $openSession->register_name];
    }

    private function formatBranchProduct(object $p, int $branchId, bool $canSeeCost): array
    {
        $stock = DB::table('stocks')->where('branch_id', $branchId)->where('product_id', $p->id)->first();
        $mode = $stock->mode ?? 'controlled';

        $payload = [
            'id' => (int) $p->id,
            'sku' => $p->sku,
            'factory_code' => $p->factory_code,
            'name' => $p->name,
            'description' => $p->description,
            'category' => $p->category,
            'brand' => $p->brand,
            'image_urls' => $p->image_urls === null ? [] : json_decode((string) $p->image_urls, true, 512, JSON_THROW_ON_ERROR),
            'retail_cents' => $p->retail_cents === null ? null : (int) $p->retail_cents,
            'wholesale_cents' => $p->wholesale_cents === null ? null : (int) $p->wholesale_cents,
            'wholesale_min_units' => (int) ($p->wholesale_min_units ?? PosService::DEFAULT_WHOLESALE_MIN_UNITS),
            'price_status' => $this->pricing->resolvePriceStatus($p),
            'sell_unit' => (bool) $p->sell_unit,
            'sell_dozen' => (bool) $p->sell_dozen,
            'sell_box' => (bool) $p->sell_box,
            'units_per_box' => $p->units_per_box === null ? null : (int) $p->units_per_box,
            'stock_mode' => $mode,
            'stock_units' => $mode === 'unlimited' ? null : (int) ($stock->units ?? 0),
            'stock_label' => $mode === 'unlimited' ? 'Ilimitado' : (string) ($stock->units ?? 0),
            'stock_configured' => $stock !== null,
        ];

        if ($canSeeCost) {
            $payload['cost_cents'] = $p->cost_cents === null ? null : (int) $p->cost_cents;
        }

        return $payload;
    }
}
