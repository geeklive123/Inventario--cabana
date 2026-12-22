<?php

namespace App\Http\Controllers;

use App\Services\ExchangeRateService;
use App\Support\TextInput;
use Illuminate\Http\Request;

class ExchangeRateController extends Controller
{
    public function show(Request $request, ExchangeRateService $service)
    {
        $params = $request->validate([
            'page' => 'sometimes|integer|min:1|max:10000',
            'per_page' => 'sometimes|integer|min:1|max:100',
        ]);

        $overview = $service->currentOverview();
        $history = $service->history(
            (int) ($params['page'] ?? 1),
            (int) ($params['per_page'] ?? 15),
        );

        return response()->json([
            'rates' => $overview['rates'],
            'min_wholesale_margin' => $overview['min_wholesale_margin'],
            'catalog_summary' => $overview['catalog_summary'],
            'history' => $history,
        ]);
    }

    public function preview(Request $request, ExchangeRateService $service)
    {
        [$proposed, $proposedMarginCents] = $this->parseRatesPayload($request, $service);
        return response()->json($service->previewChanges($proposed, $proposedMarginCents));
    }

    public function update(Request $request, ExchangeRateService $service)
    {
        [$proposed, $proposedMarginCents] = $this->parseRatesPayload($request, $service);
        $validatedExtra = $request->validate([
            'note' => ['sometimes', 'nullable', 'string', 'max:255', TextInput::plain()],
            'expected_previous_scaled' => ['sometimes', 'nullable', 'array'],
            'expected_previous_scaled.purchase' => ['sometimes', 'integer', 'min:1'],
            'expected_previous_scaled.retail' => ['sometimes', 'integer', 'min:1'],
            'expected_previous_scaled.wholesale' => ['sometimes', 'integer', 'min:1'],
            'expected_previous_margin_cents' => ['sometimes', 'nullable', 'integer', 'min:0'],
        ]);
        $note = isset($validatedExtra['note']) ? TextInput::trim($validatedExtra['note']) : null;
        if ($note === '') {
            $note = null;
        }
        $expectedPrev = $validatedExtra['expected_previous_scaled'] ?? null;
        $expectedPrevMargin = array_key_exists('expected_previous_margin_cents', $validatedExtra)
            && $validatedExtra['expected_previous_margin_cents'] !== null
            ? (int) $validatedExtra['expected_previous_margin_cents']
            : null;

        $result = $service->applyChanges(
            (int) $request->user()->id,
            $proposed,
            $note,
            $expectedPrev,
            $proposedMarginCents,
            $expectedPrevMargin,
        );
        $history = $service->history(1, 15);

        return response()->json([
            'batch_id' => $result['batch_id'],
            'updated_types' => $result['updated_types'],
            'affected_by_type' => $result['affected_by_type'],
            'affected_by_margin' => $result['affected_by_margin'],
            'total_distinct_updated_products' => $result['total_distinct_updated_products'],
            'rates' => $result['overview']['rates'],
            'min_wholesale_margin' => $result['overview']['min_wholesale_margin'],
            'catalog_summary' => $result['overview']['catalog_summary'],
            'history' => $history,
        ]);
    }

    /**
     * @return array{0:array{purchase:int,retail:int,wholesale:int},1:?int}
     */
    private function parseRatesPayload(Request $request, ExchangeRateService $service): array
    {
        $request->validate([
            'purchase_rate' => ['required'],
            'retail_rate' => ['required'],
            'wholesale_rate' => ['required'],
            'min_wholesale_margin_bs' => ['sometimes', 'nullable'],
        ]);

        $proposedMarginCents = null;
        if ($request->has('min_wholesale_margin_bs') && $request->input('min_wholesale_margin_bs') !== null && $request->input('min_wholesale_margin_bs') !== '') {
            $proposedMarginCents = $service->parseMarginBsCents(
                $request->input('min_wholesale_margin_bs'),
                'min_wholesale_margin_bs',
            );
        }

        return [
            [
                'purchase' => $service->parseRateDecimal($request->input('purchase_rate'), 'purchase_rate'),
                'retail' => $service->parseRateDecimal($request->input('retail_rate'), 'retail_rate'),
                'wholesale' => $service->parseRateDecimal($request->input('wholesale_rate'), 'wholesale_rate'),
            ],
            $proposedMarginCents,
        ];
    }
}
