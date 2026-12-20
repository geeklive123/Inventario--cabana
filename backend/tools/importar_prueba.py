#!/usr/bin/env python3
"""Copia un XLSX a una base SQLite nueva y aislada; no importa al POS."""
import argparse
from collections import Counter
from contextlib import closing
from decimal import Decimal, InvalidOperation
import hashlib
import json
from pathlib import Path
import sqlite3
import openpyxl

REQUIRED = ['SKU (Obligatorio)', 'CODIGO_FABRICA (Opcional)', 'NOMBRE_PRODUCTO', 'UNIDADES_POR_CAJA', 'VENTA_CAJA (SI/NO)', 'VENTA_DOCENA (SI/NO)', 'VENTA_UNIDAD (SI/NO)', 'COSTO_COMPRA_BS', 'PRECIO_PUBLICO_BS', 'PRECIO_MAYORISTA_BS', 'STOCK_TOTAL_UNIDADES', 'STOCK_POR_SUCURSAL']

def read_source(source):
    """Lee y valida el libro sin modificarlo; comparte reglas con el verificador."""
    source = Path(source).resolve()
    workbook = openpyxl.load_workbook(source, read_only=True, data_only=False)
    try:
        sheet = workbook['Diccionario_Maestro']
        iterator = sheet.iter_rows()
        for row in iterator:
            if any(c.value == 'SKU (Obligatorio)' for c in row):
                headers = [str(c.value) if c.value is not None else None for c in row]
                break
        else:
            raise ValueError('No se encontró la cabecera.')
        if any(h not in headers for h in REQUIRED) or len([h for h in headers if h]) != len(set(h for h in headers if h)):
            raise ValueError('Cabeceras incompletas o duplicadas.')
        index = {h: i for i, h in enumerate(headers) if h}
        rows, counts, skus, missing = [], Counter(), Counter(), []
        for row in iterator:
            sku_cell = row[index['SKU (Obligatorio)']]
            sku = sku_cell.value
            if sku is None or str(sku).strip() == '':
                if any(c.value not in (None, '') for c in row):
                    missing.append(next(c.row for c in row if c.value not in (None, '')))
                continue
            raw = {h: row[i].value for h, i in index.items()}
            issues = []
            if not isinstance(sku, str) or sku_cell.data_type == 'f': issues.append('sku_no_texto_o_formula_revisar_ceros')
            if isinstance(sku, str) and sku != sku.strip(): issues.append('sku_espacios_revisar')
            sku = str(sku)
            skus[sku] += 1
            if not raw['NOMBRE_PRODUCTO']: issues.append('nombre_vacio')
            for field in ('PRECIO_PUBLICO_BS', 'PRECIO_MAYORISTA_BS'):
                try:
                    n = Decimal(str(raw[field]))
                    if not n.is_finite() or n < 0 or n.as_tuple().exponent < -2: raise InvalidOperation
                except (InvalidOperation, ValueError): issues.append('precio_invalido:' + field)
            if any(row[i].data_type == 'f' for i in index.values()): issues.append('formula_sin_evaluar')
            issues.append('stock_sucursal_por_conciliar')
            rows.append([sku_cell.row, sku, raw, issues])
        for _, sku, _, issues in rows:
            if skus[sku] > 1: issues.append('sku_duplicado')
            counts.update(issues)
        if missing: raise ValueError('Filas con datos y SKU vacío: ' + ', '.join(map(str,missing[:100])))
        return sheet.title, rows, counts, skus
    finally:
        workbook.close()

def run(source, destination):
    source, destination = Path(source).resolve(), Path(destination).resolve()
    if source == destination or destination.exists():
        raise ValueError('El destino debe ser una base nueva, distinta del Excel.')
    sheet, rows, counts, skus = read_source(source)
    with destination.open('xb'): pass
    try:
        with closing(sqlite3.connect(destination)) as db, db:
            db.execute('CREATE TABLE source_info (source_name TEXT, sha256 TEXT, sheet TEXT)')
            db.execute('CREATE TABLE staging_rows (source_row INTEGER PRIMARY KEY, sku TEXT NOT NULL, raw_json TEXT NOT NULL, issues_json TEXT NOT NULL)')
            db.execute('INSERT INTO source_info VALUES (?, ?, ?)', (source.name, hashlib.sha256(source.read_bytes()).hexdigest(), sheet))
            db.executemany('INSERT INTO staging_rows VALUES (?, ?, ?, ?)', [(n, sku, json.dumps(raw, ensure_ascii=False, default=str), json.dumps(issues, ensure_ascii=False)) for n, sku, raw, issues in rows])
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return {'source': source.name, 'destination': str(destination), 'rows': len(rows), 'unique_skus': len(skus), 'issue_counts': dict(counts), 'status': 'pendiente_revision_sin_confirmacion'}

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    args = parser.parse_args()
    print(json.dumps(run(args.source, args.destination), ensure_ascii=False, indent=2))
