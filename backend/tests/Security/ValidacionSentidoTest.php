<?php
namespace Tests\Security;

use App\Support\TextInput;
use Tests\TestCase;

class ValidacionSentidoTest extends TestCase {
    private function passes(\Closure $rule, string $value): bool {
        $ok=true; $rule('campo',$value,function () use (&$ok) { $ok=false; }); return $ok;
    }

    public function test_un_texto_tiene_que_decir_algo(): void {
        foreach (['...','---','a','  '] as $vacio) $this->assertFalse($this->passes(TextInput::meaningful(2),$vacio),$vacio);
        $this->assertTrue($this->passes(TextInput::meaningful(2),'Caja 1'));
        $this->assertFalse($this->passes(TextInput::meaningful(2,true),'12345'));
        $this->assertTrue($this->passes(TextInput::meaningful(2,true),'Ana Pérez'));
    }

    public function test_el_tipo_de_cambio_fuera_de_rango_se_rechaza(): void {
        $service=app(\App\Services\ExchangeRateService::class);
        $this->assertSame(136000,$service->parseRateDecimal('13.60','retail_rate'));
        foreach (['1360','0.5'] as $malo) {
            try { $service->parseRateDecimal($malo,'retail_rate'); $this->fail("Se aceptó {$malo}"); }
            catch (\Illuminate\Validation\ValidationException $e) { $this->assertArrayHasKey('retail_rate',$e->errors()); }
        }
    }
}
