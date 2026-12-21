<?php
namespace App\Exceptions;

use Illuminate\Http\JsonResponse;

/** El total esperado por la caja ya no coincide con el calculado por el servidor. La venta no se registra. */
class PriceChangedException extends \RuntimeException {
    public function __construct(public readonly array $quote) {
        parent::__construct('Los precios cambiaron. Revisa el nuevo total antes de cobrar.');
    }
    public function render(): JsonResponse {
        return response()->json(['message'=>$this->getMessage(),'code'=>'PRICE_CHANGED','quote'=>$this->quote],409);
    }
}
