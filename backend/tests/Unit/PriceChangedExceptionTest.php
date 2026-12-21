<?php
namespace Tests\Unit;

use App\Exceptions\PriceChangedException;
use Tests\TestCase;

/** Si el total cambió entre la cotización y el cobro, la caja recibe 409 con la cotización nueva. */
class PriceChangedExceptionTest extends TestCase {
    public function test_responde_409_con_codigo_y_cotizacion_nueva(): void {
        $quote=['lines'=>[['sku'=>'JG-1001','units'=>3,'unit_cents'=>800,'subtotal_cents'=>2400]],'total_cents'=>2400];
        $response=(new PriceChangedException($quote))->render();

        $this->assertSame(409,$response->getStatusCode());
        $body=$response->getData(true);
        $this->assertSame('PRICE_CHANGED',$body['code']);
        $this->assertSame($quote,$body['quote']);
        $this->assertSame('Los precios cambiaron. Revisa el nuevo total antes de cobrar.',$body['message']);
    }
}
