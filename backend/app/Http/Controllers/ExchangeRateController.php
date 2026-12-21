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
            'catalog_summary' => $overview['catalog_summary'],
            'history' => $history,
        ]);
    }

    public function preview(Request $request, ExchangeRateService $service)
    {
        $proposed = $this->parseRatesPayload($request, $service);
        return response()->json($service->previewChanges($proposed));
    }

    public function update(Request $request, ExchangeRateService $service)
    {
        $proposed = $this->parseRatesPayload($request, $service);
        $validatedExtra = $request->validate([
            'note' => ['sometimes', 'nullable', 'string', 'max:255', TextInput::plain()],
            'expected_previous_scaled' => ['sometimes', 'nullable', 'array'],
            'expected_previous_scaled.purchase' => ['sometimes', 'integer', 'min:1'],
            'expected_previous_scaled.retail' => ['sometimes', 'integer', 'min:1'],
            'expected_previous_scaled.wholesale' => ['sometimes', 'integer', 'min:1'],
        ]);
        $note = isset($validatedExtra['note']) ? TextInput::trim($validatedExtra['note']) : null;
        if ($note === '') {
            $note = null;
        }
        $expectedPrev = $validatedExtra['expected_previous_scaled'] ?? null;

        $result = $service->applyChanges((int) $request->user()->id, $proposed, $note, $expectedPrev);
        $history = $service->history(1, 15);

        return response()->json([
            'batch_id' => $result['batch_id'],
            'updated_types' => $result['updated_types'],
            'affected_by_type' => $result['affected_by_type'],
            'total_distinct_updated_products' => $result['total_distinct_updated_products'],
            'rates' => $result['overview']['rates'],
            'catalog_summary' => $result['overview']['catalog_summary'],
            'history' => $history,
        ]);
    }

    private function parseRatesPayload(Request $request, ExchangeRateService $service): array
    {
        $request->validate([
            'purchase_rate' => ['required'],
            'retail_rate' => ['required'],
            'wholesale_rate' => ['required'],
        ]);

        return [
            'purchase' => $service->parseRateDecimal($request->input('purchase_rate'), 'purchase_rate'),
            'retail' => $service->parseRateDecimal($request->input('retail_rate'), 'retail_rate'),
            'wholesale' => $service->parseRateDecimal($request->input('wholesale_rate'), 'wholesale_rate'),
        ];
    }
}
