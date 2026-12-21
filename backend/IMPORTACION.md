# Migración de productos

La pantalla **«Migración de catálogo»** y su API (`/api/admin/catalog-imports`) se eliminaron el 2026-12-21. Servían para comparar un Excel fuente con el catálogo y proponer stock por sucursal, pero la confirmación nunca se habilitó y el catálogo real ya está cargado. Los productos nuevos se crean desde **Productos** («Nuevo producto» o «Agregar varios») y la mercadería que llega se registra en **Recepciones**.

También se eliminaron los scripts que leían el Excel (`tools/importar_prueba.py`, `tools/verificar_catalogo_fuente.py`, `tools/crear_fuente_demo_sqlite.py`, `tools/aplicar_reportes_catalogo.php`) y ya no hace falta Python con `openpyxl`. Las tablas `catalog_imports`, `catalog_import_rows`, `catalog_import_stock_proposals` y `catalog_import_reports` se conservan sin uso: no se borran para no perder lotes que existan en otra base. Se pueden eliminar con una migración cuando se confirme que no hacen falta.

## Entorno SQLite temporal ficticio

Mientras se evalúa el incidente de MariaDB, el desarrollo usa `backend/runtime/sqlite-temporal/catalogo.sqlite`, una base distinta de `importacion_prueba.sqlite` y de las copias de recuperación. Contiene todas las migraciones, una sucursal, cuatro cajas, cuentas demo y productos ficticios. El archivo `.env` de MySQL no se modifica ni se usa para seleccionar la base: el lanzador fija explícitamente SQLite y sus rutas en el proceso.

Para preparar este entorno en otra copia del proyecto, ejecutar desde PowerShell en `backend`. `init` solo funciona si `runtime/sqlite-temporal` no existe; nunca reinicia ni sobrescribe un entorno existente. Si la inicialización falla, detenerse y revisar esa carpeta antes de actuar.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion init
```

Para iniciar el backend ya preparado:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion serve
```

Para detener el servidor usar Ctrl+C. El lanzador rechaza configuración Laravel en caché y escucha únicamente en `http://127.0.0.1:8000`. No habilita acceso externo.

La cuenta es `admin.demo@example.test`; las cajeras demo usan `cajera1.demo@example.test` a `cajera4.demo@example.test`. La contraseña aleatoria exclusiva de esta base se puede consultar localmente con `Get-Content .\runtime\sqlite-temporal\clave-demo.txt`. Mantener ese archivo y `app.key` privados: están bajo `runtime`, excluido del repositorio. Son credenciales solo de demostración y no deben reutilizarse. Los datos y sesiones de esta base son ficticios.

Para comprobar la conexión HTTP sin mostrar credenciales, dejar el servidor ejecutándose y abrir otra ventana PowerShell en `backend`:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\comprobar_http_sqlite.ps1
```

La comprobación consulta un endpoint de salud habilitado únicamente por el lanzador local con la base temporal y comprueba que SQLite responde. No inicia sesión ni verifica el flujo completo de reportes. Si falla, comprobar que el servidor temporal esté activo y que el puerto 8000 no lo ocupe otro proceso; no iniciar MariaDB para resolverlo.

