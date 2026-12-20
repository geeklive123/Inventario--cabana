import importlib.util
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
import openpyxl

spec = importlib.util.spec_from_file_location('importar', Path(__file__).resolve().parents[1] / 'tools' / 'importar_prueba.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from verificar_catalogo_fuente import verify

class ImportTest(unittest.TestCase):
    def test_isolated_staging_keeps_sku_and_detects_duplicate_without_overwriting(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, target = Path(tmp)/'source.xlsx', Path(tmp)/'stage.sqlite'
            book = openpyxl.Workbook(); sheet = book.active; sheet.title = 'Diccionario_Maestro'; sheet.append(module.REQUIRED)
            row = {h: '' for h in module.REQUIRED}
            row.update({'SKU (Obligatorio)':'001A', 'NOMBRE_PRODUCTO':'Juguete', 'PRECIO_PUBLICO_BS':5, 'PRECIO_MAYORISTA_BS':4, 'STOCK_POR_SUCURSAL':'Central: 2'})
            sheet.append([row[h] for h in module.REQUIRED]); sheet.append([row[h] for h in module.REQUIRED]); book.save(source)
            before = source.read_bytes(); summary = module.run(source,target)
            self.assertEqual(summary['issue_counts']['sku_duplicado'], 2)
            with closing(sqlite3.connect(target)) as db:
                sku, raw, issues = db.execute('select sku, raw_json, issues_json from staging_rows limit 1').fetchone()
                self.assertEqual(sku,'001A'); self.assertEqual(json.loads(raw)['STOCK_POR_SUCURSAL'],'Central: 2'); self.assertIn('sku_duplicado',json.loads(issues))
            with self.assertRaises(ValueError): module.run(source,target)
            self.assertEqual(source.read_bytes(),before)

    def test_verifica_la_fuente_y_detecta_alteracion_de_la_zona_temporal(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, target = Path(tmp)/'source.xlsx', Path(tmp)/'stage.sqlite'
            book = openpyxl.Workbook(); sheet = book.active; sheet.title = 'Diccionario_Maestro'; sheet.append(module.REQUIRED)
            row = {h:'' for h in module.REQUIRED}
            row.update({'SKU (Obligatorio)':'000A','NOMBRE_PRODUCTO':'Juguete','PRECIO_PUBLICO_BS':5,'PRECIO_MAYORISTA_BS':4})
            sheet.append([row[h] for h in module.REQUIRED]); book.save(source); book.close()
            module.run(source,target)
            before_source, before_stage=source.read_bytes(),target.read_bytes()
            self.assertEqual(verify(source,target)['rows'],1)
            self.assertEqual(source.read_bytes(),before_source); self.assertEqual(target.read_bytes(),before_stage)
            with closing(sqlite3.connect(target)) as db, db:
                db.execute("update staging_rows set sku='ALTERADO'")
            with self.assertRaises(ValueError): verify(source,target)
            self.assertEqual(source.read_bytes(),before_source)

    def test_rechaza_filas_con_datos_sin_sku(self):
        with tempfile.TemporaryDirectory() as tmp:
            source, target=Path(tmp)/'source.xlsx',Path(tmp)/'stage.sqlite'
            book=openpyxl.Workbook(); sheet=book.active; sheet.title='Diccionario_Maestro'; sheet.append(module.REQUIRED)
            row={h:'' for h in module.REQUIRED}; row['NOMBRE_PRODUCTO']='Sin SKU'
            sheet.append([row[h] for h in module.REQUIRED]); book.save(source); book.close()
            with self.assertRaisesRegex(ValueError,'SKU vacío'): module.run(source,target)
            self.assertFalse(target.exists())
