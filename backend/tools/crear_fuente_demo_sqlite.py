"""Crea únicamente un Excel y una zona temporal ficticios en un directorio nuevo."""
from pathlib import Path
import sys
import openpyxl
from importar_prueba import REQUIRED, run

folder = Path(__file__).resolve().parents[1] / 'runtime' / 'sqlite-temporal'
source, staging = folder / 'fuente_ficticia.xlsx', folder / 'fuente_ficticia.sqlite'
if not folder.is_dir() or source.exists() or staging.exists():
    raise SystemExit('Directorio ausente o archivos ficticios ya existentes; no se sobrescribió nada.')
book = openpyxl.Workbook()
sheet = book.active
sheet.title = 'Diccionario_Maestro'
sheet.append(REQUIRED)
for sku, name, ref, stock in [
    ('DEMO-001', 'DEMO - Juguete controlado', 'DEMO-REF-001', 'DEMO - Sucursal de prueba: 5 u.'),
    ('000NUEVO', 'DEMO - Producto nuevo', 'REF-FICTICIA', 'Sin stock fisico (0 u.)'),
    ('demo-001', 'DEMO - Posible colisión', 'OTRA-REF', ''),
]:
    row = dict.fromkeys(REQUIRED, '')
    row.update({'SKU (Obligatorio)': sku, 'CODIGO_FABRICA (Opcional)': ref,
                'NOMBRE_PRODUCTO': name, 'VENTA_UNIDAD (SI/NO)': 'SI',
                'VENTA_CAJA (SI/NO)': 'NO', 'VENTA_DOCENA (SI/NO)': 'NO',
                'PRECIO_PUBLICO_BS': 10, 'PRECIO_MAYORISTA_BS': 8,
                'STOCK_TOTAL_UNIDADES': 0, 'STOCK_POR_SUCURSAL': stock})
    sheet.append([row[h] for h in REQUIRED])
with source.open('xb') as target:
    book.save(target)
book.close()
print('Filas ficticias preparadas:', run(source, staging)['rows'])
