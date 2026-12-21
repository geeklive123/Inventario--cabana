# Continuar el proyecto desde otra computadora

El repositorio de GitHub es **público**. Contiene código e historial, incluidos los nombres y correos registrados en los commits; el propietario autorizó su publicación. No colocar contraseñas, tokens, certificados, bases, Excel original ni respaldos en Git.

## Obtener las ramas

En una computadora Windows de desarrollo, con Git autenticado para escribir, elegir una carpeta que no exista o esté vacía. El piloto de impresión actual verifica una ruta exacta; para reproducirlo sin modificar código usar la ruta siguiente:

```powershell
git clone --branch feature/impresion https://github.com/geeklive123/Inventario--cabana.git C:\Dev\Mundo-Juguete-integracion
cd C:\Dev\Mundo-Juguete-integracion
git fetch origin
git status --short --branch
git branch -r
git log --oneline -8
```

Las otras ramas publicadas son `feature/qr-backend` e `integration/qr-pos`. Consultarlas con `git log origin/feature/qr-backend` o `git log origin/integration/qr-pos`. Antes de cambiar de rama, revisar y conservar cualquier modificación local; no usar reset o limpieza destructiva. `feature/ui-cabana` y sus cambios sin registrar no forman parte de esta publicación y deben coordinarse con Antigravity.

## Qué recupera Git y qué no

Se recuperan migraciones, servicios, interfaz React integrada en `backend/resources/js/pos`, pruebas y documentación. Las ramas preservan el historial del piloto y de la integración QR/POS. El repositorio **no contiene** `.env`, contraseñas demo, claves, SQLite, Excel, copias de recuperación, `vendor`, `node_modules` ni compilaciones. Los datos y ventas de prueba de la computadora anterior no aparecen automáticamente. Para trasladar datos o respaldos reales se necesita un procedimiento separado, seguro y aprobado; no copiar las carpetas de recuperación de MariaDB a Git ni asumir que MariaDB se recuperó.

## Preparar únicamente una prueba ficticia

1. Instalar las versiones compatibles de PHP, Composer, Node.js y Python; Python necesita `openpyxl`. Revisar `backend/IMPORTACION.md`, `docs/ARQUITECTURA.md` y `docs/PILOTO_VENTA_IMPRESION.md`. No conectarse a MariaDB de producción.
2. Desde `backend`, instalar dependencias y compilar con `composer install`, `npm ci` y `npm run build`. Si se requiere `.env`, crearlo desde `.env.example` **solo si no existe**, sin copiar credenciales de otra instalación.
3. Para una instalación nueva, revisar que `backend/runtime/sqlite-temporal` no exista y que 8087 esté libre. El inicializador crea una SQLite nueva, una clave, contraseña y datos ficticios; no sustituye una carpeta existente:

   ```powershell
   cd C:\Dev\Mundo-Juguete-integracion\backend
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion init -Puerto 8087
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion serve -Puerto 8087
   ```

   Si Python no se encuentra, establecer `MUNDO_JUGUETE_IMPORT_PYTHON` al ejecutable que tenga `openpyxl`. La contraseña ficticia se consulta localmente en `runtime/sqlite-temporal/clave-demo.txt`; no publicarla ni copiarla al repositorio. La base y la sesión de prueba son nuevas.
4. El piloto RAW requiere además **activación expresa**, la ruta exacta anterior y una cola Windows `Star BSC10` en `USB007`. No activarlo en otra computadora hasta verificar modelo, puerto, permisos y aprobación para imprimir. Cuando corresponda, seguir `docs/PILOTO_VENTA_IMPRESION.md`. `CABANA_PRINT_PILOT=1` no debe emplearse en producción; el piloto no es el agente definitivo.

## Verificaciones y próximos pasos

Ejecutar pruebas en bases aisladas según `backend/PRUEBAS.md` y `docs/PRUEBAS_QR.md`; PHPUnit configura SQLite en memoria. El banco real sigue bloqueado y ninguna variable del frontend autoriza un cobro. Consultar `docs/PLAN_CONSOLIDACION.md` antes de integrar la rama de Antigravity o despliegues. No fusionar `main` sin aprobación, no emplear `migrate:fresh` ni `db:wipe` sobre bases existentes y no importar los 814 productos reales hasta resolver la conciliación de stock.
