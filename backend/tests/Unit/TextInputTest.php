<?php
namespace Tests\Unit;

use App\Support\TextInput;
use PHPUnit\Framework\TestCase;

/** Normalización de texto escrito por usuarios: nombres, SKU, correos, motivos. */
class TextInputTest extends TestCase {
    private function failures(\Closure $rule, mixed $value): array {
        $messages=[];
        $rule('nombre',$value,function (string $message) use (&$messages) { $messages[]=$message; });
        return $messages;
    }

    public function test_trim_quita_espacios_unicode_a_ambos_lados(): void {
        $this->assertSame('Pelota',TextInput::trim('  Pelota  '));
        $this->assertSame('Pelota',TextInput::trim("\u{00A0}Pelota\u{00A0}"));            // NBSP
        $this->assertSame('Pelota',TextInput::trim("\u{FEFF}\u{200B}Pelota\t\n"));        // BOM y zero-width
        $this->assertSame('Caja 1',TextInput::trim('Caja 1'));                            // espacios internos se conservan
    }

    public function test_trim_no_toca_valores_que_no_son_texto(): void {
        $this->assertSame(5,TextInput::trim(5));
        $this->assertNull(TextInput::trim(null));
        $this->assertSame(['a'],TextInput::trim(['a']));
    }

    public function test_detecta_caracteres_de_control_e_invisibles(): void {
        $this->assertFalse(TextInput::hasForbidden('Oso de peluche 30 cm'));
        $this->assertFalse(TextInput::hasForbidden('Muñeca tejida · «edición» ñandú'));
        $this->assertTrue(TextInput::hasForbidden("Oso\u{0000}"));     // nulo
        $this->assertTrue(TextInput::hasForbidden("JG\u{200B}-1001")); // zero-width en un SKU
        $this->assertTrue(TextInput::hasForbidden("abc\u{202E}def"));  // override bidi
        $this->assertTrue(TextInput::hasForbidden("línea\nnueva"));    // salto en texto de una línea
    }

    public function test_en_modo_multilinea_permite_saltos_y_tabulaciones(): void {
        $this->assertFalse(TextInput::hasForbidden("Primera línea\nSegunda\tcon tab\r\n",true));
        $this->assertTrue(TextInput::hasForbidden("Texto\u{0007}",true));   // campana
        $this->assertTrue(TextInput::hasForbidden("Texto\u{2028}",true));   // separador de línea Unicode
    }

    public function test_utf8_invalido_se_rechaza(): void {
        $this->assertTrue(TextInput::hasForbidden("\xC3\x28"));
    }

    public function test_regla_plain_rechaza_vacios_y_caracteres_ocultos(): void {
        $rule=TextInput::plain();
        $this->assertSame([],$this->failures($rule,'Sucursal Central'));
        $this->assertCount(1,$this->failures($rule,"   \u{00A0} "));
        $this->assertStringContainsString('caracteres no permitidos',$this->failures($rule,"Caja\u{200B}")[0]);
        $this->assertSame([],$this->failures($rule,123), 'Los no-texto los valida otra regla');
    }

    public function test_key_compara_sin_mayusculas_ni_espacios_laterales(): void {
        $this->assertSame(TextInput::key('ana.flores@cabana.bo'),TextInput::key('  Ana.Flores@Cabana.BO '));
        $this->assertSame('ñandú',TextInput::key('ÑANDÚ'));
        $this->assertNotSame(TextInput::key('001A'),TextInput::key('1A'), 'Los ceros a la izquierda del SKU cuentan');
    }
}
