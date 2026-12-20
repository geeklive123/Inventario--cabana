#!/usr/bin/env python3
"""Verifica Excel y zona temporal sin escribir en ninguno de los dos."""
import argparse
from contextlib import closing
import hashlib
import json
from pathlib import Path
import sqlite3
from importar_prueba import read_source

def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def verify(source, staging):
    source, staging = Path(source).resolve(), Path(staging).resolve()
    before_source, before_stage = digest(source), digest(staging)
    sheet, rows, _, _ = read_source(source)
    if len(rows) > 10000: raise ValueError('El lote supera 10000 filas.')
    with closing(sqlite3.connect(staging.as_uri() + '?mode=ro&immutable=1', uri=True)) as db:
        if db.execute('pragma integrity_check').fetchone()[0] != 'ok': raise ValueError('Zona temporal dañada.')
        meta = db.execute('select source_name, sha256, sheet from source_info').fetchall()
        if meta != [(source.name, before_source, sheet)]: raise ValueError('La fuente no coincide con la zona temporal.')
        stored = db.execute('select source_row,sku,raw_json,issues_json from staging_rows order by source_row').fetchall()
    if len(stored) != len(rows): raise ValueError('La cantidad de filas no coincide.')
    for (n, sku, raw, issues), (srow, ssku, sraw, sissues) in zip(rows, stored):
        canonical = json.loads(json.dumps(raw, ensure_ascii=False, default=str))
        if (n,sku,canonical,issues) != (srow,ssku,json.loads(sraw),json.loads(sissues)):
            raise ValueError('Los datos temporales no coinciden con la fila de origen ' + str(n))
    if before_source != digest(source) or before_stage != digest(staging): raise ValueError('La fuente cambió durante la revisión.')
    return {'ok':True,'source_sha256':before_source,'staging_sha256':before_stage,'rows':len(rows),'sheet':sheet}

if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path); parser.add_argument('staging',type=Path)
    args=parser.parse_args()
    try:
        print(json.dumps(verify(args.source,args.staging),ensure_ascii=True))
    except (ValueError, OSError, sqlite3.Error, KeyError, json.JSONDecodeError) as exc:
        print(json.dumps({'ok':False,'error':str(exc)},ensure_ascii=True))
        raise SystemExit(1)
