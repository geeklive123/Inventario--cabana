#!/usr/bin/env python3
"""Resumen no destructivo de una exportación del catálogo en XLSX."""
import argparse
from collections import Counter
from pathlib import Path
import openpyxl

REQUIRED = ['SKU (Obligatorio)', 'CODIGO_FABRICA (Opcional)', 'NOMBRE_PRODUCTO', 'UNIDADES_POR_CAJA', 'VENTA_CAJA (SI/NO)', 'VENTA_DOCENA (SI/NO)', 'VENTA_UNIDAD (SI/NO)', 'COSTO_COMPRA_BS', 'PRECIO_PUBLICO_BS', 'PRECIO_MAYORISTA_BS', 'STOCK_TOTAL_UNIDADES', 'STOCK_POR_SUCURSAL', 'URL_IMAGENES (Comas)']

def audit(path):
    book = openpyxl.load_workbook(path, read_only=True, data_only=False)
    try:
        sheet = book['Diccionario_Maestro']
        rows = sheet.iter_rows(values_only=False)
        header = None
        for row in rows:
            values = [c.value for c in row]
            if 'SKU (Obligatorio)' in values:
                header = {str(v): i for i, v in enumerate(values) if v is not None}
                break
        if header is None or any(x not in header for x in REQUIRED):
            raise ValueError('No se encontraron las columnas obligatorias esperadas.')
        counts, skus = Counter(), Counter()
        for row in rows:
            def cell(name): return row[header[name]]
            sku = cell('SKU (Obligatorio)').value
            if sku is None or str(sku).strip() == '': continue
            counts['productos'] += 1
            skus[str(sku)] += 1
            counts['sku_numericos_excel'] += isinstance(sku, (int, float)) and not isinstance(sku, bool)
            counts['sku_formula'] += cell('SKU (Obligatorio)').data_type == 'f'
            for name, label in [('CODIGO_FABRICA (Opcional)','sin_codigo_fabrica'),('URL_IMAGENES (Comas)','sin_url_imagen')]:
                value = cell(name).value
                counts[label] += value is None or str(value).strip() == ''
            stock = cell('STOCK_TOTAL_UNIDADES').value
            counts['stock_cero'] += isinstance(stock,(int,float)) and not isinstance(stock,bool) and stock == 0
            counts['stock_no_numerico_o_formula'] += not isinstance(stock,(int,float)) or isinstance(stock,bool)
            for name, label in [('VENTA_CAJA (SI/NO)','venta_caja_si'),('VENTA_DOCENA (SI/NO)','venta_docena_si'),('VENTA_UNIDAD (SI/NO)','venta_unidad_si')]:
                counts[label] += str(cell(name).value).strip().upper() == 'SI'
        counts['sku_duplicados_distintos'] = sum(n > 1 for n in skus.values())
        return counts
    finally:
        book.close()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archivo', type=Path)
    args = parser.parse_args()
    try:
        result = audit(args.archivo)
    except (OSError, KeyError, ValueError) as exc:
        parser.exit(2, f'No se pudo auditar el archivo: {exc}\n')
    for key in ['productos','sku_duplicados_distintos','sku_numericos_excel','sku_formula','sin_codigo_fabrica','sin_url_imagen','stock_cero','stock_no_numerico_o_formula','venta_caja_si','venta_docena_si','venta_unidad_si']:
        print(f'{key}: {result[key]}')
    print('Aviso: los códigos numéricos de Excel pueden haber perdido ceros; verificar contra el origen.')

if __name__ == '__main__': main()
