<?php

namespace App\Support;

use DOMDocument;
use DOMXPath;
use Illuminate\Validation\ValidationException;
use ZipArchive;

/**
 * Lector y escritor nativo de libros Excel OpenXML (.xlsx) usando ZipArchive + DOMDocument.
 * - Sin dependencias externas (100% compatible con SiteGround y SQLite local).
 * - Conserva SKU exactamente como texto (xml:space="preserve", inlineStr + formato '@'),
 *   respetando ceros iniciales y espacios significativos.
 * - Protegido contra XXE (LIBXML_NONET) y archivos ZIP desproporcionados.
 */
class XlsxSpreadsheet
{
    private const MAX_UNCOMPRESSED_XML_BYTES = 15728640; // 15 MB
    private const MAX_ROWS = 10000;
    private const MAX_COLS = 64;

    /**
     * Genera el contenido binario de un archivo .xlsx con una hoja.
     *
     * @param  list<string>  $headers
     * @param  list<list<array{type:'text'|'number'|'blank',value:string|null}>>  $rows
     */
    public static function writeSingleSheet(string $sheetName, array $headers, array $rows): string
    {
        $tmpFile = tempnam(sys_get_temp_dir(), 'cabana_xlsx_');
        if ($tmpFile === false) {
            throw new \RuntimeException('No se pudo crear archivo temporal para generar Excel.');
        }

        $zip = new ZipArchive();
        if ($zip->open($tmpFile, ZipArchive::OVERWRITE) !== true) {
            @unlink($tmpFile);
            throw new \RuntimeException('No se pudo inicializar el archivo Excel (.xlsx).');
        }

        try {
            $safeSheetName = mb_substr(preg_replace('/[\[\]\*\?\/\\\\:]/u', '-', $sheetName) ?: 'Precios_USD', 0, 31);

            $zip->addFromString('[Content_Types].xml', self::contentTypesXml());
            $zip->addFromString('_rels/.rels', self::rootRelsXml());
            $zip->addFromString('xl/workbook.xml', self::workbookXml($safeSheetName));
            $zip->addFromString('xl/_rels/workbook.xml.rels', self::workbookRelsXml());
            $zip->addFromString('xl/styles.xml', self::stylesXml());
            $zip->addFromString('xl/worksheets/sheet1.xml', self::worksheetXml($headers, $rows));
            $zip->close();

            $binary = file_get_contents($tmpFile);
            if ($binary === false) {
                throw new \RuntimeException('No se pudo leer el archivo Excel generado.');
            }
            return $binary;
        } finally {
            @unlink($tmpFile);
        }
    }

    /**
     * Lee la primera hoja de un archivo .xlsx y devuelve una lista de filas indexadas por columna (0..N),
     * conservando el número de fila original de Excel (1-based) y el texto exacto de cada celda.
     *
     * @return list<array{excel_row:int,cells:list<array{raw:string,is_numeric:bool}>}>
     */
    public static function readFirstSheet(string $filePath): array
    {
        $zip = new ZipArchive();
        $opened = $zip->open($filePath);
        if ($opened !== true) {
            throw ValidationException::withMessages([
                'file' => 'El archivo no es un libro Excel (.xlsx) válido.',
            ]);
        }

        try {
            $sharedStrings = [];
            if ($zip->locateName('xl/sharedStrings.xml') !== false) {
                $ssXml = self::readBoundedEntry($zip, 'xl/sharedStrings.xml');
                $sharedStrings = self::parseSharedStrings($ssXml);
            }

            $sheetPath = self::resolveFirstWorksheetPath($zip);
            if ($zip->locateName($sheetPath) === false) {
                throw ValidationException::withMessages([
                    'file' => 'El archivo Excel (.xlsx) no contiene hojas de cálculo legibles.',
                ]);
            }

            $sheetXml = self::readBoundedEntry($zip, $sheetPath);
            return self::parseWorksheet($sheetXml, $sharedStrings);
        } finally {
            $zip->close();
        }
    }

    private static function readBoundedEntry(ZipArchive $zip, string $entryName): string
    {
        $stat = $zip->statName($entryName);
        if ($stat === false || ($stat['size'] ?? 0) > self::MAX_UNCOMPRESSED_XML_BYTES) {
            throw ValidationException::withMessages([
                'file' => 'El contenido interno del archivo Excel supera el límite de seguridad.',
            ]);
        }
        $content = $zip->getFromName($entryName);
        if (!is_string($content) || $content === '') {
            throw ValidationException::withMessages([
                'file' => 'No se pudo leer el contenido interno del archivo Excel.',
            ]);
        }
        return $content;
    }

    private static function loadXmlSafe(string $xml): DOMDocument
    {
        if (preg_match('/<!DOCTYPE|<!ENTITY/i', $xml) === 1) {
            throw ValidationException::withMessages([
                'file' => 'El archivo XML contiene declaraciones de entidad no permitidas.',
            ]);
        }
        $dom = new DOMDocument();
        $prev = libxml_use_internal_errors(true);
        try {
            $ok = $dom->loadXML($xml, LIBXML_NONET | LIBXML_COMPACT);
        } finally {
            libxml_clear_errors();
            libxml_use_internal_errors($prev);
        }
        if (!$ok) {
            throw ValidationException::withMessages([
                'file' => 'El archivo Excel (.xlsx) está dañado o tiene un formato XML inválido.',
            ]);
        }
        return $dom;
    }

    /**
     * @return list<string>
     */
    private static function parseSharedStrings(string $xml): array
    {
        $dom = self::loadXmlSafe($xml);
        $xpath = new DOMXPath($dom);
        $xpath->registerNamespace('s', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main');

        $strings = [];
        foreach ($xpath->query('//s:sst/s:si') ?: [] as $siNode) {
            $text = '';
            $directT = $xpath->query('./s:t', $siNode);
            if ($directT && $directT->length > 0) {
                $text = $directT->item(0)->nodeValue ?? '';
            } else {
                foreach ($xpath->query('./s:r/s:t', $siNode) ?: [] as $rNode) {
                    $text .= $rNode->nodeValue ?? '';
                }
            }
            $strings[] = $text;
        }
        return $strings;
    }

    private static function resolveFirstWorksheetPath(ZipArchive $zip): string
    {
        if ($zip->locateName('xl/worksheets/sheet1.xml') !== false) {
            return 'xl/worksheets/sheet1.xml';
        }
        for ($i = 0; $i < $zip->numFiles; $i++) {
            $name = (string) $zip->getNameIndex($i);
            if (preg_match('~^xl/worksheets/sheet\d+\.xml$~i', $name) === 1) {
                return $name;
            }
        }
        return 'xl/worksheets/sheet1.xml';
    }

    /**
     * @param  list<string>  $sharedStrings
     * @return list<array{excel_row:int,cells:list<array{raw:string,is_numeric:bool}>}>
     */
    private static function parseWorksheet(string $xml, array $sharedStrings): array
    {
        $dom = self::loadXmlSafe($xml);
        $xpath = new DOMXPath($dom);
        $xpath->registerNamespace('s', 'http://schemas.openxmlformats.org/spreadsheetml/2006/main');

        $rows = [];
        $rowNodes = $xpath->query('//s:sheetData/s:row');
        if (!$rowNodes) {
            return [];
        }

        if ($rowNodes->length > self::MAX_ROWS) {
            throw ValidationException::withMessages([
                'file' => 'El archivo supera el máximo permitido de ' . self::MAX_ROWS . ' filas.',
            ]);
        }

        $fallbackRowNum = 0;
        foreach ($rowNodes as $rowNode) {
            $fallbackRowNum++;
            $rAttr = $rowNode->attributes?->getNamedItem('r')?->nodeValue;
            $excelRow = is_string($rAttr) && ctype_digit($rAttr) ? (int) $rAttr : $fallbackRowNum;

            $cellsMap = [];
            $maxColIdx = -1;
            $nextSequentialCol = 0;

            foreach ($xpath->query('./s:c', $rowNode) ?: [] as $cellNode) {
                $cellRef = $cellNode->attributes?->getNamedItem('r')?->nodeValue ?? '';
                $colIdx = $cellRef !== '' ? self::columnIndexFromCellRef($cellRef) : $nextSequentialCol;
                if ($colIdx < 0 || $colIdx >= self::MAX_COLS) {
                    continue;
                }
                $nextSequentialCol = $colIdx + 1;

                $cellType = $cellNode->attributes?->getNamedItem('t')?->nodeValue ?? '';
                $rawText = '';
                $isNumeric = false;

                if ($cellType === 'inlineStr') {
                    foreach ($xpath->query('./s:is//s:t', $cellNode) ?: [] as $tNode) {
                        $rawText .= $tNode->nodeValue ?? '';
                    }
                } elseif ($cellType === 's') {
                    $vNode = $xpath->query('./s:v', $cellNode)?->item(0);
                    $idxStr = trim((string) ($vNode?->nodeValue ?? ''));
                    if ($idxStr !== '' && ctype_digit($idxStr) && isset($sharedStrings[(int) $idxStr])) {
                        $rawText = $sharedStrings[(int) $idxStr];
                    }
                } elseif ($cellType === 'str' || $cellType === 'e') {
                    $vNode = $xpath->query('./s:v', $cellNode)?->item(0);
                    $rawText = (string) ($vNode?->nodeValue ?? '');
                } elseif ($cellType === 'b') {
                    $vNode = $xpath->query('./s:v', $cellNode)?->item(0);
                    $rawText = ((string) ($vNode?->nodeValue ?? '')) === '1' ? 'TRUE' : 'FALSE';
                } else {
                    // Celda numérica o general sin tipo explícito
                    $vNode = $xpath->query('./s:v', $cellNode)?->item(0);
                    if ($vNode !== null) {
                        $rawText = trim((string) ($vNode->nodeValue ?? ''));
                        $isNumeric = $rawText !== '';
                    }
                }

                $cellsMap[$colIdx] = [
                    'raw' => $rawText,
                    'is_numeric' => $isNumeric,
                ];
                if ($colIdx > $maxColIdx) {
                    $maxColIdx = $colIdx;
                }
            }

            if ($maxColIdx < 0) {
                continue;
            }

            $denseCells = [];
            for ($c = 0; $c <= $maxColIdx; $c++) {
                $denseCells[$c] = $cellsMap[$c] ?? ['raw' => '', 'is_numeric' => false];
            }

            $rows[] = [
                'excel_row' => $excelRow,
                'cells' => $denseCells,
            ];
        }

        return $rows;
    }

    public static function columnIndexFromCellRef(string $cellRef): int
    {
        if (!preg_match('/^([A-Za-z]+)/', $cellRef, $m)) {
            return -1;
        }
        $letters = strtoupper($m[1]);
        $index = 0;
        $len = strlen($letters);
        for ($i = 0; $i < $len; $i++) {
            $index = $index * 26 + (ord($letters[$i]) - ord('A') + 1);
        }
        return $index - 1;
    }

    public static function columnLettersFromIndex(int $colIndex): string
    {
        $n = $colIndex + 1;
        $letters = '';
        while ($n > 0) {
            $rem = ($n - 1) % 26;
            $letters = chr(ord('A') + $rem) . $letters;
            $n = intdiv($n - 1, 26);
        }
        return $letters;
    }

    private static function escapeXml(string $value): string
    {
        // Eliminar caracteres de control XML 1.0 inválidos excepto tab, CR, LF.
        $clean = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F]/u', '', $value) ?? '';
        return htmlspecialchars($clean, ENT_XML1 | ENT_QUOTES, 'UTF-8');
    }

    /**
     * @param  list<string>  $headers
     * @param  list<list<array{type:'text'|'number'|'blank',value:string|null}>>  $rows
     */
    private static function worksheetXml(array $headers, array $rows): string
    {
        $colCount = count($headers);
        $colsXml = '<cols>';
        $widths = [20, 18, 40, 20, 20, 20, 22];
        for ($c = 0; $c < $colCount; $c++) {
            $colNum = $c + 1;
            $w = $widths[$c] ?? 18;
            $styleAttr = $c === 0 ? ' style="2"' : '';
            $colsXml .= "<col min=\"{$colNum}\" max=\"{$colNum}\" width=\"{$w}\" customWidth=\"1\"{$styleAttr}/>";
        }
        $colsXml .= '</cols>';

        $sheetData = '<sheetData>';

        // Fila 1: encabezados (style="1")
        $sheetData .= '<row r="1">';
        foreach ($headers as $cIdx => $header) {
            $ref = self::columnLettersFromIndex($cIdx) . '1';
            $escaped = self::escapeXml($header);
            $sheetData .= "<c r=\"{$ref}\" s=\"1\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{$escaped}</t></is></c>";
        }
        $sheetData .= '</row>';

        // Filas de datos (2..N)
        $rowNumber = 1;
        foreach ($rows as $rowCells) {
            $rowNumber++;
            $sheetData .= "<row r=\"{$rowNumber}\">";
            foreach ($rowCells as $cIdx => $cell) {
                $ref = self::columnLettersFromIndex($cIdx) . $rowNumber;
                $type = $cell['type'] ?? 'blank';
                $val = $cell['value'] ?? null;

                if ($type === 'blank' || $val === null || $val === '') {
                    // Conservar estilo texto '@' en columna SKU (s="2") o moneda decimal en precios (s="3")
                    $s = $cIdx < 4 ? '2' : '3';
                    $sheetData .= "<c r=\"{$ref}\" s=\"{$s}\"/>";
                } elseif ($type === 'number') {
                    $escaped = self::escapeXml($val);
                    $sheetData .= "<c r=\"{$ref}\" s=\"3\"><v>{$escaped}</v></c>";
                } else {
                    $escaped = self::escapeXml($val);
                    $sheetData .= "<c r=\"{$ref}\" s=\"2\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{$escaped}</t></is></c>";
                }
            }
            $sheetData .= '</row>';
        }

        $sheetData .= '</sheetData>';

        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
            . $colsXml
            . $sheetData
            . '</worksheet>';
    }

    private static function contentTypesXml(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            . '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            . '<Default Extension="xml" ContentType="application/xml"/>'
            . '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            . '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            . '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
            . '</Types>';
    }

    private static function rootRelsXml(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
            . '</Relationships>';
    }

    private static function workbookXml(string $sheetName): string
    {
        $escaped = self::escapeXml($sheetName);
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            . 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            . '<sheets><sheet name="' . $escaped . '" sheetId="1" r:id="rId1"/></sheets>'
            . '</workbook>';
    }

    private static function workbookRelsXml(): string
    {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            . '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
            . '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
            . '</Relationships>';
    }

    private static function stylesXml(): string
    {
        // Estilo 0: General, Estilo 1: Encabezado negrita, Estilo 2: Texto exacto '@' (numFmtId=49), Estilo 3: Decimal 0.00 (numFmtId=2)
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            . '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            . '<fonts count="2">'
            . '<font><sz val="11"/><name val="Calibri"/></font>'
            . '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>'
            . '</fonts>'
            . '<fills count="3">'
            . '<fill><patternFill patternType="none"/></fill>'
            . '<fill><patternFill patternType="gray125"/></fill>'
            . '<fill><patternFill patternType="solid"><fgColor rgb="FF263746"/></patternFill></fill>'
            . '</fills>'
            . '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'
            . '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
            . '<cellXfs count="4">'
            . '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'
            . '<xf numFmtId="49" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1"/>'
            . '<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
            . '<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>'
            . '</cellXfs>'
            . '</styleSheet>';
    }
}
