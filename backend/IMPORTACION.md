# Migración de productos — revisión sin confirmación

El Excel `Diccionario_Maestro_MUNDO_JUGUETE_2026-12-19.xlsx` y `backend/importacion_prueba.sqlite` son fuentes de solo lectura. El verificador `tools/verificar_catalogo_fuente.py` relee el Excel con `openpyxl`, comprueba cabeceras, filas con datos sin SKU, fórmulas y demás incidencias del lector existente, integridad de SQLite, hashes, identidad de la hoja y equivalencia fila por fila de los datos e incidencias de la zona temporal. Si falta una fila o la fuente cambia, detiene la preparación. El lector no modifica ninguno de los dos archivos.

El backend prepara una copia en `catalog_imports` y `catalog_import_rows` para revisión, con hashes de ambas fuentes, número de fila, datos originales e incidencias. La combinación de hashes es única: repetir la preparación vuelve a verificar los archivos y reutiliza el lote. Las propuestas de stock se registran por separado como eventos con usuario, fecha y nota; no alteran productos ni existencias. El lote permanece en `review`. **No existe confirmación de catálogo habilitada**: el endpoint de confirmación responde 409 y no hay sobrescritura automática.

Se implementó además un reporte inmutable de resumen, colación y huellas del catálogo y del resultado, con usuario y fecha. Repetir un reporte idéntico del mismo usuario lo reutiliza; si cambia el catálogo o resultado se crea otro. No guarda una copia histórica del detalle por fila, por lo que no reconstruye detalles antiguos si cambian las huellas. La migración `2026_12_19_000007_catalog_import_reports` **está pendiente en MySQL local** por la interrupción de InnoDB; las rutas responderían 503 allí hasta aplicarla. Sí está aplicada en el SQLite ficticio. No ejecutar migraciones mientras la instancia MariaDB esté afectada.

## Resultado revisado en desarrollo

La ejecución local preparó el lote **1** con 814 filas, usando la colación `utf8mb4_unicode_ci` de la columna SKU de MariaDB. Al repetirla se reutilizó el lote 1; una comparación de los productos y stocks locales antes y después no detectó cambios. El lote se creó por una tarea local, por eso `created_by` es null; las propuestas registradas por la API sí registran el usuario. No se crearon productos ni se realizaron asignaciones de stock.

Frente al catálogo **local de desarrollo**, la vista previa observó 814 posibles nuevos, 0 coincidencias exactas y 0 conflictos de SKU o datos. Esto no compara ni certifica el catálogo del sistema actual en producción. Los conteos de revisión, que pueden solaparse, fueron: 33 filas con referencias de código de fábrica por revisar; 814 con alguna revisión de precios o costos; 813 con revisión de presentaciones; 814 con revisión de imagen; y 814 con stock pendiente. Por ejemplo, el costo requiere confirmar unidad y moneda, las presentaciones requieren confirmar precios específicos y las referencias de imágenes requieren verificar acceso. Estos conteos no son autorizaciones de carga ni implican necesariamente errores.

La vista previa vuelve a comparar con el catálogo al consultarla, por lo que sus resultados pueden cambiar si ese catálogo cambia. `new`, `exact_match` y `conflict` son categorías excluyentes; un SKU idéntico con datos o precios distintos aparece en `conflict` y conserva su coincidencia exacta en `matches`. Los valores originales y cualquier diferencia están disponibles para revisión. Las referencias de fábrica repetidas se advierten como posibles relaciones, sin asumir que sean duplicados.

## Stock por sucursal

`STOCK_TOTAL_UNIDADES` es un total y `STOCK_POR_SUCURSAL` es texto descriptivo. El lector detecta de forma provisional la forma `Sucursal Central: 36 u.` y muestra nombre y cantidad como candidatos; nunca los vincula automáticamente con un ID de sucursal. También señala diferencias con el total. `Sin stock fisico (0 u.)` no identifica una sucursal: el cero es un dato de origen pendiente, no un stock ilimitado ni un conteo por cada sucursal. Otros formatos se conservan sin interpretación. En este libro 648 filas indican ausencia de stock físico y 166 tienen un desglose con nombre; las 814 requieren conciliación.

Una propuesta necesita una sucursal existente, cantidad entera no negativa o null si se desconoce, y nota. Cada versión nueva registra usuario y fecha; repetir exactamente la última propuesta del mismo usuario reutiliza el evento. La última por sucursal se puede mostrar como propuesta vigente, pero todas siguen `pending_review`. No se elige modalidad de stock, no se crea una existencia y no se aprueba el conteo. Antes de aplicar cualquier inventario debe acordarse el mapeo de sucursales, fecha y procedencia del conteo, modalidad por producto y política de diferencias.

## Colisiones y límites

En MariaDB/MySQL la vista previa consulta la colación real de `products.sku` y compara sus pesos, además de advertir posibles diferencias por espacios ASCII iniciales o finales; los SKU originales no se transforman. Se probaron con datos ficticios mayúsculas, acentos y espacios en MariaDB. Los nombres y referencias diferentes de una coincidencia exacta, precios y presentaciones incompatibles, imágenes inválidas o distintas, y fórmulas sin evaluar se señalan para revisión. En SQLite se usa una aproximación explícitamente marcada `collation.verified:false`; no sirve para aprobar el lote. Otros espacios Unicode, colaciones o versiones requieren pruebas adicionales.

`raw` conserva todas las columnas del Excel para decidir luego el tratamiento de VIP, oferta, costo, imágenes y otros campos. El acceso a enlaces no se consulta por red. Las propuestas de stock no resuelven automáticamente otros conflictos ni cambian los valores de origen. Faltan una política de creación y actualización, decisiones de conciliación, aprobación trazable, validación final contra cambios concurrentes y el implementador de carga; no activar la confirmación antes de resolverlos.

## Requisitos locales

La preparación por `POST /api/admin/catalog-imports` ejecuta Python con `openpyxl`. Por defecto usa `python` en el PATH del proceso Laravel; si ese intérprete no tiene la biblioteca, configurar `MUNDO_JUGUETE_IMPORT_PYTHON` con la ruta de un intérprete que sí la tenga **antes de iniciar el servidor**. Para este periodo usar el lanzador SQLite documentado abajo, no `php artisan serve` con la configuración MySQL existente:

```powershell
cd C:\Dev\Mundo-Juguete\backend
$env:MUNDO_JUGUETE_IMPORT_PYTHON = 'C:\ruta\a\python.exe'
& $env:MUNDO_JUGUETE_IMPORT_PYTHON -c "import openpyxl; print(openpyxl.__version__)"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion serve
```

No es necesario cambiar el PATH ni guardar credenciales de MySQL. Si el servidor ya está iniciado, reiniciarlo con la variable cuando sea necesario. Consultar un lote ya preparado no requiere ejecutar Python. El verificador también se puede ejecutar directamente con ese intérprete y las rutas del Excel y SQLite, sin escritura:

```powershell
& $env:MUNDO_JUGUETE_IMPORT_PYTHON tools/verificar_catalogo_fuente.py ..\Diccionario_Maestro_MUNDO_JUGUETE_2026-12-19.xlsx .\importacion_prueba.sqlite
```

El antiguo `tools/importar_prueba.py` sigue creando solo una base SQLite de destino nueva y nunca sustituye una existente. Las rutas API, permisos y respuestas están en [CONTRATO_API.md](CONTRATO_API.md); las pruebas y sus bases aisladas están en [PRUEBAS.md](PRUEBAS.md).

Después de recuperar la instancia y verificar sus bases, `php tools/aplicar_reportes_catalogo.php` comprueba que el destino sea `mundo_juguete_dev` local, revisa si la tabla o la migración ya existen y aplica únicamente la migración aditiva pendiente. No lo ejecutar durante la recuperación de InnoDB. La creación del lote 1 ya se hizo y no requiere repetirla.

## Entorno SQLite temporal ficticio

Mientras se evalúa el incidente de MariaDB, el desarrollo usa `backend/runtime/sqlite-temporal/catalogo.sqlite`, una base distinta de `importacion_prueba.sqlite` y de las copias de recuperación. Ya se inicializó en esta computadora con todas las migraciones, incluida la de reportes, una sucursal, cuatro cajas, cuentas demo y productos ficticios. El Excel y la zona de preparación de tres filas en ese directorio también son ficticios. El archivo `.env` de MySQL no se modifica ni se usa para seleccionar la base: el lanzador fija explícitamente SQLite y sus rutas en el proceso.

Para preparar este entorno en otra copia del proyecto, instalar Python con `openpyxl` y ejecutar desde PowerShell en `backend`. `init` solo funciona si `runtime/sqlite-temporal` no existe; nunca reinicia ni sobrescribe un entorno existente. Si la inicialización falla, detenerse y revisar esa carpeta antes de actuar.

```powershell
# Si python no tiene openpyxl, indicar el ejecutable que sí lo tiene:
$env:MUNDO_JUGUETE_IMPORT_PYTHON = 'C:\ruta\a\python.exe'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion init
```

Para iniciar el backend ya preparado, seleccionar igualmente un Python con `openpyxl` y ejecutar:

```powershell
$env:MUNDO_JUGUETE_IMPORT_PYTHON = 'C:\ruta\a\python.exe'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion serve
```

En este equipo se comprobó `openpyxl` en `C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1218-836-0_26.1218.836.0_x64__3k8sg7r9htsxt\dependencies\python\python.exe`; esa ruta puede cambiar si se actualiza Codex. El `python` predeterminado de este equipo no tenía el paquete al comprobarlo. Para detener el servidor usar Ctrl+C. El lanzador rechaza configuración Laravel en caché y escucha únicamente en `http://127.0.0.1:8000`. No habilita acceso externo.

La cuenta es `admin.demo@example.test`; las cajeras demo usan `cajera1.demo@example.test` a `cajera4.demo@example.test`. La contraseña aleatoria exclusiva de esta base se puede consultar localmente con `Get-Content .\runtime\sqlite-temporal\clave-demo.txt`. Mantener ese archivo y `app.key` privados: están bajo `runtime`, excluido del repositorio. Son credenciales solo de demostración y no deben reutilizarse. Los datos y sesiones de esta base son ficticios.

Para comprobar la conexión HTTP sin mostrar credenciales, dejar el servidor ejecutándose y abrir otra ventana PowerShell en `backend`:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\comprobar_http_sqlite.ps1
```

La comprobación consulta un endpoint de salud habilitado únicamente por el lanzador local con la base temporal y comprueba que SQLite responde. No inicia sesión ni verifica el flujo completo de reportes. Si falla, comprobar que el servidor temporal esté activo y que el puerto 8000 no lo ocupe otro proceso; no iniciar MariaDB para resolverlo.

Después de iniciar sesión, el frontend puede hacer `POST /api/admin/catalog-imports` para preparar el lote ficticio, consultar la vista previa y registrar propuestas y reportes según [CONTRATO_API.md](CONTRATO_API.md). La confirmación siempre devuelve 409; no se aplican propuestas a `stocks`. Las colisiones de SQLite son una aproximación con `collation.verified: false`, no validan la colación real de MariaDB. Más adelante deben verificarse pesos de colación, índices únicos, migración de reportes, transacciones y concurrencia en una instancia MariaDB dedicada y recuperada o nueva, nunca en la instancia compartida afectada.

