# Mundo Juguete — inicio del proyecto

Base de preparación para el sistema multisucursal de Importadora Cabana. Este paquete no es una aplicación Laravel ni un POS terminado: contiene decisiones, alcance, reglas de colaboración y un verificador de la exportación de productos.

## Primeros pasos
1. Revisar `docs/01-reglas.md` y `docs/02-plan.md`.
2. En una computadora con Python y openpyxl, ejecutar `python tools/auditar_catalogo.py ruta/al/catalogo.xlsx`.
3. Preparar PHP, Composer y una base de datos de desarrollo; crear Laravel cuando se disponga de las dependencias y se acuerde el repositorio.
4. Usar datos y credenciales de prueba. No tocar el sistema de Google ni importar sobre producción.

No incluye el Excel original: consérvalo por separado. El informe no modifica el archivo fuente ni guarda nombres, códigos o precios de productos.
