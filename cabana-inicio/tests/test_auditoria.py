import sys
import tempfile
import unittest
from pathlib import Path
import openpyxl
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from auditar_catalogo import REQUIRED, audit

class AuditoriaTest(unittest.TestCase):
    def test_conserva_sku_y_detecta_duplicados_sin_escribir(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'catalogo.xlsx'
            w = openpyxl.Workbook(); s = w.active; s.title = 'Diccionario_Maestro'; s.append(REQUIRED)
            def row(sku):
                d = {'SKU (Obligatorio)':sku,'NOMBRE_PRODUCTO':'Juguete','STOCK_TOTAL_UNIDADES':0,'VENTA_UNIDAD (SI/NO)':'SI'}
                return [d.get(k,'') for k in REQUIRED]
            s.append(row('00123')); s.append(row('00123')); s.append(row('123')); w.save(path)
            before = path.read_bytes(); result = audit(path)
            self.assertEqual(result['productos'],3)
            self.assertEqual(result['sku_duplicados_distintos'],1)
            self.assertEqual(result['sku_numericos_excel'],0)
            self.assertEqual(result['stock_cero'],3)
            self.assertEqual(path.read_bytes(),before)

if __name__ == '__main__': unittest.main()
