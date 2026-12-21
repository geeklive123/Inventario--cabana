# Continuar el proyecto desde otra computadora

El repositorio GitHub es público. No subir credenciales, `.env`, bases, Excel original, certificados, datos reales ni respaldos. Esta guía corresponde a `integration/qr-pos`; la rama reúne el trabajo integrado de backend, interfaz y piloto de impresión. No fusionar `main` sin autorización.

## Recuperar código

En un equipo autorizado, elegir una carpeta nueva y vacía. El piloto de impresión verifica una ruta exacta; utilizarla solo si está disponible y no contiene otro proyecto:

```powershell
git clone --branch integration/qr-pos https://github.com/geeklive123/Inventario--cabana.git C:\Dev\Mundo-Juguete-integracion
cd C:\Dev\Mundo-Juguete-integracion
git fetch origin
git status --short --branch
git log --oneline -8
```

Git recupera el código y la documentación, no las bases, claves de aplicación, usuarios demo, dependencias, credenciales, archivos originales ni copias de recuperación. No asumir que MariaDB fue recuperada. Conservar y coordinar cualquier trabajo independiente de Antigravity; no sobrescribir ni descartar cambios existentes.

## Preparar y arrancar SQLite ficticia

Instalar PHP y extensiones compatibles, Composer, Node.js y Python con `openpyxl`. En `backend`, ejecutar `composer install`, `npm ci` y `npm run build`. Verificar que el puerto 8087 esté libre y que `backend\runtime\sqlite-temporal` no exista antes de inicializar. La acción `init` crea una base nueva, una clave de aplicación y usuarios ficticios; se niega a sobrescribir un entorno previo:

```powershell
cd C:\Dev\Mundo-Juguete-integracion\backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion init -Puerto 8087
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion serve -Puerto 8087
```

El sistema queda en `http://127.0.0.1:8087`. Para un entorno temporal existente, no ejecutar `init` ni borrarlo: revisar su estado y conservar una copia coherente antes de aplicar migraciones. La contraseña ficticia se consulta localmente en `runtime\sqlite-temporal\clave-demo.txt`; no publicarla. El piloto RAW requiere activación expresa y verificación de la impresora; no habilitarlo en producción.

## Migraciones y permiso bancario

Las migraciones aditivas `2026_12_21_000011_create_qr_reconciliation_runs` y `2026_12_21_000012_create_bank_settings` se probaron en SQLite en memoria. No se aplicaron al entorno persistente anterior. Una instalación temporal **nueva** las ejecuta mediante `init`; en una instalación existente primero verificar la base y el respaldo, y aplicar las migraciones solo con la conexión SQLite temporal explícita. No usar `migrate:fresh` ni `db:wipe`; no conectar ni iniciar la MariaDB original.

Cuando la migración bancaria esté aplicada en la base correcta, un operador con acceso local y la contraseña del administrador puede conceder el permiso específico con `php artisan baneco:autorizar-administrador correo-del-administrador`, ejecutado en el mismo contexto de configuración y APP_KEY de esa base. La contraseña se solicita de forma oculta y la acción se audita; no colocarla como argumento. Volver a iniciar sesión. Antes de ejecutar Artisan fuera del lanzador, fijar y verificar explícitamente la conexión SQLite, `APP_KEY` y caché de configuración; no depender de un `.env` que pueda apuntar a otra base.

El menú **Configuración · Pagos QR** conserva credenciales cifradas y exige confirmar la identidad para guardar. No introducir datos bancarios reales en el entorno ficticio. El botón de prueba y la habilitación responden bloqueados; el banco real sigue deshabilitado. `APP_KEY` debe conservarse y respaldarse por separado: cambiarla impediría descifrar las credenciales existentes. Las credenciales de Cabana corresponden a producción; certificación requiere otras credenciales y acuerdo con el banco.

## Estado y pendientes

El backend tiene cancelación QR simulada, conciliación administrativa por API, ventas y piloto de un ticket; el panel bancario guarda configuración cifrada. Las pruebas más recientes constan en `backend/ESTADO.md`. La migración bancaria y el permiso aún no se aplicaron a una base persistente. No se han hecho solicitudes reales al banco.

Pendientes: prueba completa navegador–Laravel con proveedor simulado, interfaz de cancelación y conciliación, concurrencia con seis cajas en InnoDB dedicado, revisión de trazas y proxies, validación de autenticación y habilitación únicamente tras autorización expresa, y agente de impresión definitivo. La primera prueba de Bs 1 requiere autorización separada y acuerdo con el banco. No importar los 814 productos hasta conciliar el stock. Para el contrato del panel y su coordinación con Antigravity consultar `backend/CONTRATO_API.md` y `docs/CONFIGURACION_BANCARIA_QR.md`.
## Simulación QR integrada

El simulador usa `runtime/sqlite-qr-simulado`, con SQLite, APP_KEY, cuentas y cookies independientes de `runtime/sqlite-temporal`. Nunca copiar la base que contiene configuración bancaria a este directorio. Solo si el directorio simulado no existe, inicializarlo una vez; la acción se niega a sobrescribirlo. Después iniciar en 8087, si está libre:

```powershell
cd C:\Dev\Mundo-Juguete-integracion\backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion init -Puerto 8087 -SimuladorQr
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\sqlite_temporal.ps1 -Accion serve -Puerto 8087 -SimuladorQr
```

El proveedor ficticio no hace HTTP al banco ni imprime. Las ventas e inventario son ficticios; el formulario simulado rechaza guardar y probar credenciales bancarias. No usar el simulador en producción ni escanear el QR ficticio. Para desarrollo normal, omitir el modificador y revisar el entorno y sus permisos antes de iniciarlo.
## Continuación: acceso bancario privado

En esta computadora, la configuración real se conserva en `backend/runtime/sqlite-temporal`, separada de `sqlite-qr-simulado`; no copiarla al simulador ni a Git. El usuario local privado es `admin.privado@cabana.local`; su contraseña está exclusivamente en `backend/runtime/sqlite-temporal/acceso-admin-privado.txt`, accesible solo a las identidades Windows autorizadas. Abrir ese archivo localmente sin publicar su contenido. El permiso bancario se retiró de los administradores demo. La clave APP_KEY original no se regeneró. Existe una copia SQLite coherente previa al cambio de permisos de usuario y respaldos de ACL en la misma carpeta protegida; conservarlos protegidos y no publicarlos.

No se ha realizado autenticación real. El entorno privado SQLite permite inspeccionar la configuración, pero la prueba bancaria real sigue bloqueada deliberadamente por los requisitos del servidor: producción sin debug, MySQL dedicado y caché compartida con bloqueo. No apuntar a la MariaDB original ni debilitar estas comprobaciones. Antes de continuar, diseñar y verificar un entorno compatible y su canal HTTPS: el endpoint de cifrado bancario coloca parámetros sensibles en la URL, de modo que hay que comprobar que proxy, observabilidad, cliente y registros del banco no los conserven. Confirmar requisitos con el banco sin transmitir credenciales. Solo entonces solicitar al propietario autorización expresa para autenticar; guardar, autenticar y habilitar cobros son acciones distintas. QR general sigue deshabilitado; no ejecutar cron, cobros ni generar QR reales.
