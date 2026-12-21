<?php

namespace Tests\Unit;

use App\Http\Controllers\AdminPriceExcelController;
use App\Support\XlsxSpreadsheet;
use Tests\TestCase;

class XlsxSpreadsheetTest extends TestCase
{
    public function test_roundtrip_preserves_leading_zeros_significant_spaces_and_column_positions(): void
    {
        $rows = [
            [
                ['type' => 'text', 'value' => '00123'],
                ['type' => 'blank', 'value' => null],
                ['type' => 'text', 'value' => 'Auto con ceros'],
                ['type' => 'text', 'value' => 'Vehículos'],
                ['type' => 'number', 'value' => '9.00'],
                ['type' => 'blank', 'value' => null],
                ['type' => 'number', 'value' => '14.00'],
            ],
            [
                ['type' => 'text', 'value' => ' 001A + B '],
                ['type' => 'text', 'value' => 'REF-09'],
                ['type' => 'text', 'value' => 'Muñeca Espacios'],
                ['type' => 'blank', 'value' => null],
                ['type' => 'blank', 'value' => null],
                ['type' => 'number', 'value' => '5.00'],
                ['type' => 'text', 'value' => 'BORRAR'],
            ],
        ];

        $binary = XlsxSpreadsheet::writeSingleSheet(
            'Precios_USD',
            AdminPriceExcelController::TEMPLATE_HEADERS,
            $rows,
        );

        $tmp = tempnam(sys_get_temp_dir(), 'xlsx_test_');
        $this->assertNotFalse($tmp);
        file_put_contents($tmp, $binary);

        try {
            $parsed = XlsxSpreadsheet::readFirstSheet($tmp);
            $this->assertCount(3, $parsed);
            $this->assertSame('SKU', $parsed[0]['cells'][0]['raw']);
            $this->assertSame('PRECIO_MAYORISTA_USD', $parsed[0]['cells'][6]['raw']);

            $this->assertSame('00123', $parsed[1]['cells'][0]['raw']);
            $this->assertSame('', $parsed[1]['cells'][1]['raw']);
            $this->assertSame('9.00', $parsed[1]['cells'][4]['raw']);
            $this->assertSame('', $parsed[1]['cells'][5]['raw']);
            $this->assertSame('14.00', $parsed[1]['cells'][6]['raw']);

            $this->assertSame(' 001A + B ', $parsed[2]['cells'][0]['raw']);
            $this->assertSame('5.00', $parsed[2]['cells'][5]['raw']);
            $this->assertSame('BORRAR', $parsed[2]['cells'][6]['raw']);
        } finally {
            @unlink($tmp);
        }
    }
}
