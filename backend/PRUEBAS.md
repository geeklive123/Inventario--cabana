# Pruebas aisladas

Las pruebas Laravel usan exclusivamente SQLite en memoria (`:memory:`). `phpunit.xml` fuerza el entorno y la conexión; `tests/TestCase.php` comprueba la configuración efectiva antes de que `RefreshDatabase` ejecute migraciones, y genera una clave efímera para las sesiones de prueba. Una configuración en caché que apunte a otra base hará que las pruebas se detengan. Ninguna prueba requiere importar el Excel ni usa datos de negocio.

En PowerShell, desde `backend`, en un entorno PHP normal:

```powershell
$env:APP_ENV='testing'
$env:DB_CONNECTION='sqlite'
$env:DB_DATABASE=':memory:'
$env:DB_URL=''
php artisan test
```

En el sandbox de esta ejecución, `is_readable` devolvió falso para archivos que se abren correctamente y PHPUnit no arrancó. Para ese problema concreto se ejecutó PHPUnit directamente con una adaptación limitada al proceso, que comprueba la lectura mediante `fopen`:

```powershell
php -d disable_functions=is_readable -d auto_prepend_file=tests/support/readability-workaround.php vendor/phpunit/phpunit/phpunit --configuration phpunit.xml
```

Usar primero las cuatro variables del ejemplo anterior. La adaptación no cambia PHP, dependencias ni configuración de producción y no es necesaria donde `is_readable` funcione. Las pruebas Python requieren `openpyxl`: `python -m unittest discover -s tests -p 'test_*.py' -v` y `python -m unittest discover -s ../cabana-inicio/tests -v`.

Los datos utilizados por PHPUnit se crean y desaparecen en memoria. El usuario informó que el seeder para datos ficticios persistentes ya se ejecutó en MySQL local; la comprobación del flujo en ese motor sigue pendiente. Ver [DESARROLLO_LOCAL.md](DESARROLLO_LOCAL.md). No ejecutar migraciones ni sembradores contra una base cuya identidad no se haya comprobado.

Las pruebas PHPUnit del Sprint 04 verifican reintentos secuenciales, rollback de venta, caja y clave, efectivo recibido y cambio, recálculo de precios, movimientos, arqueo y permisos. Su configuración sigue bloqueando cualquier base distinta de SQLite en memoria; no modificar esa protección para apuntar a `mundo_juguete_dev`.

## Concurrencia MySQL/InnoDB aislada

**No ejecutar las pruebas MySQL en la instancia compartida de XAMPP.** Una base separada en el mismo servidor comparte InnoDB y sus logs con las demás bases. Durante el Sprint 05 el servidor compartido dejó de arrancar y señaló un tablespace temporal ausente de una base sintética creada por estas pruebas. Solo deben repetirse en una instancia de pruebas dedicada, con directorio de datos separado y sin proyectos, una vez preparada y verificada de forma independiente. No se cambió la IP ni el puerto de XAMPP.

En esa instancia dedicada, desde PowerShell, con PHP y credenciales de pruebas configuradas para Laravel:

```powershell
cd C:\Dev\Mundo-Juguete\backend
$env:MUNDO_JUGUETE_TEST_SERVER_EXCLUSIVE='1'
php tests/mysql_concurrency/run.php
```

El arnés exige la confirmación `MUNDO_JUGUETE_TEST_SERVER_EXCLUSIVE=1` y rechaza el servidor si ve bases ajenas a las de sistema o a las creadas por estas pruebas. La comprobación solo alcanza las bases visibles para la cuenta y **no demuestra por sí sola que la instancia sea dedicada**; verificar manualmente que tenga directorio de datos propio y no aloje otros proyectos. Luego crea una base nueva `mundo_juguete_test_<identificador aleatorio>`, exige host local, fuerza el nombre de prueba y una URL de conexión vacía antes de arrancar Laravel, rechaza configuración en caché o socket alternativo y comprueba la base activa. `CREATE DATABASE` falla si el nombre ya existe; no usa ni elimina `mundo_juguete_dev`, no acepta una base existente y no ejecuta `migrate:fresh` ni comandos de borrado. Aplica migraciones normales solo a la base nueva, crea datos ficticios y un marcador aleatorio que cada proceso verifica antes de operar. No imprime contraseñas ni el marcador. Requiere permiso para crear bases, acceso a `information_schema.INNODB_LOCK_WAITS`/`INNODB_TRX` (habitualmente privilegio `PROCESS` en MariaDB), `pdo_mysql`, `proc_open` y tablas InnoDB. Si no puede comprobar la espera de ambos procesos, falla en vez de declarar una prueba exitosa.

En cada escenario un proceso coordinador bloquea la fila correspondiente, inicia dos procesos independientes, comprueba que ambos esperan un bloqueo InnoDB y después libera la fila. Se comprueban los resultados y los registros finales para: dos ventas de la última unidad; venta frente a ajuste de salida; dos ventas iguales con la misma clave; y la misma clave con distintos importes. Al terminar, la base sintética queda creada para inspección; cada ejecución crea otra y no elimina ninguna. La conexión servidor no selecciona la base de desarrollo. El arnés consulta los controladores y servicios reales con solicitudes Laravel sintéticas, pero no prueba el transporte HTTP, el middleware de sesión ni CSRF.

La ejecución registrada usó MariaDB 10.4.32 de XAMPP, InnoDB y aislamiento `REPEATABLE-READ`: los cuatro escenarios pasaron. Las pruebas siguen siendo un conjunto limitado de intercalados, no una prueba exhaustiva. Faltan pruebas en otras versiones de MySQL y bajo carga, transporte HTTP real, aperturas simultáneas de caja, venta frente a cambio de precio o modalidad, venta o egreso frente a cierre, y recuperación tras abortos, pérdida de conexión y bloqueos prolongados. No apuntar estas pruebas a la base de desarrollo ni modificar el guard de PHPUnit para hacerlo.

## Sprint 05 — verificación de fuente y colación

Las pruebas Python (`python -m unittest discover -s tests -p 'test_*.py' -v`, con `openpyxl`) crean libros y SQLite ficticios, verifican integridad y detección de cambios y rechazan filas con datos sin SKU. PHPUnit prueba preparación repetible, permisos, vista previa, conflictos, propuestas, reportes y que no se escriben productos ni stock; las pruebas usan fuentes ficticias. La prueba de integración adicional ejecuta el verificador Python real si `MUNDO_JUGUETE_IMPORT_PYTHON` identifica un Python con `openpyxl`; de lo contrario se marca como omitida. Por separado se verificaron anteriormente las 814 filas reales y sus hashes con el verificador Python de solo lectura.

`php tests/mysql_catalog_import/run.php` crea una base MySQL nueva y usa solo datos ficticios para probar colisiones de colación. Comparte el mismo guard de instancia dedicada descrito arriba; no ejecutarlo en el XAMPP compartido. Antes del incidente pasaron las pruebas de mayúsculas, acentos y espacios con MariaDB `utf8mb4_unicode_ci`; la ampliación de reportes no pudo repetirse porque el servidor dejó de estar disponible. Las bases sintéticas creadas quedaron para revisión; no se borraron.
