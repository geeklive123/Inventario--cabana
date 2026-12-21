# Estado de desarrollo — Mundo Juguete

Base de desarrollo; no apta para operación con dinero real. La base local `mundo_juguete_dev` ya tenía migraciones y datos ficticios. Durante el Sprint 01 se verificó la conexión local y se aplicó exclusivamente la migración aditiva `2026_12_19_000002_add_user_active`: los usuarios existentes quedan activos por defecto. No se reiniciaron tablas ni se cerró la caja demo que estaba abierta.

## Sprint 01 — fundamentos

Hay autenticación por sesión y CSRF, consulta de usuario actual y control de cuentas activas. El administrador puede consultar, crear y editar usuarios, cambiar su rol o estado, asignar sucursales, y consultar, crear y renombrar sucursales y cajas. Las rutas administrativas requieren rol `admin`; la cajera no tiene esos permisos. Los listados no exponen contraseñas ni hashes. Las validaciones impiden retirar la sucursal de una caja abierta, desactivar o cambiar el rol de su responsable, quitarse el propio rol de administrador o desactivarse. No se borran registros históricos.

Como decisiones provisionales, el administrador administra todas las sucursales, pero también necesita asignación explícita para operar el POS; cada caja y cada usuario solo tienen una sesión de caja activa. La gestión y el alcance de roles deben validarse con el negocio. No hay recuperación ni cambio de contraseña por API, revocación inmediata y duradera de sesiones, auditoría administrativa ni paginación. Una cuenta inactiva se rechaza en su siguiente solicitud; si se reactiva antes de dicha solicitud, una sesión previa podría seguir vigente. No usar estas funciones para producción antes de resolverlo y revisar la seguridad del despliegue.

Hay búsqueda por SKU exacto, cotización, apertura y cierre individuales y venta en efectivo con caja abierta. El stock controlado descuenta unidades e impide vender sin existencias; el ilimitado registra unidades vendidas y muestra `Ilimitado`. Al volver a controlado se exige conteo físico y se registra usuario y fecha. Se debe validar con el negocio la agrupación de presentaciones por SKU. Al confirmar ventas se bloquean los productos mientras se calculan y registran sus precios; se probaron algunas carreras en MariaDB y faltan otras verificaciones de concurrencia.

Las pruebas de Sprint 01 usaron exclusivamente SQLite en memoria: 15 pruebas PHP y 160 aserciones. Las pruebas de interfaz y el flujo manual completo sobre MySQL se posponen hasta contar con pantallas; la caja demo previamente abierta queda pendiente de revisión.

## Sprint 02 — productos

El administrador puede listar, buscar, crear y editar productos, incluidos inactivos; las cajeras pueden buscar productos activos en sucursales asignadas y consultar disponibilidad sin ver el costo. Se conservan SKU como texto y referencia de fábrica independiente. Se añadieron descripción, categoría, marca, costo opcional en centavos y referencias de imágenes; los precios y presentaciones existentes se reutilizan. El costo y los precios se validan como enteros exactos de centavos. El alta no crea ni modifica stock; un producto sin inventario configurado no se puede vender. La regla de precio público/mayorista se calcula en el servidor y las ventas conservan sus precios históricos.

Se aplicó a `mundo_juguete_dev` exclusivamente la migración aditiva `2026_12_19_000003_extend_products`, sin reiniciar tablas ni importar productos. Una comprobación de solo lectura confirmó las columnas nuevas y la sintaxis de búsqueda literal en MySQL; la columna SKU usa `utf8mb4_unicode_ci`. Las pruebas automatizadas de Sprint 02 usaron SQLite en memoria: **19 pruebas PHP y 233 aserciones**, todas aprobadas, con la adaptación de `is_readable` descrita en [PRUEBAS.md](PRUEBAS.md). Cubren permisos, búsquedas, SKU exacto, campos, imágenes, dinero, presentaciones, disponibilidad, precio por cantidad e historial. La API nueva aún no se probó manualmente sobre MySQL; quedan pendientes carreras de cambio de precio y casos límite de la colación del índice SKU. El índice existente puede rechazar SKU que solo difieran en mayúsculas o espacios finales.

Siguen pendientes confirmar con el negocio la agrupación de presentaciones, el significado del costo y la moneda de compra, la gestión y el acceso real a imágenes y la conciliación del stock importado por sucursal. No hay carga ni validación remota de imágenes: solo se guardan referencias. Los productos creados sin stock no quedan habilitados automáticamente para una venta.

## Sprint 03 — inventario

Se añadieron consultas de inventario por producto y sucursal y configuración inicial controlada o ilimitada. El administrador asignado a la sucursal puede registrar entradas, ajustes firmados, conteos físicos y cambios de modalidad; se exige motivo, y de ilimitado a controlado se exige conteo físico. Las cajeras asignadas pueden consultar. Los productos sin configurar se distinguen de los ilimitados; los ilimitados devuelven cantidad null y etiqueta `Ilimitado`.

Los movimientos nuevos registran sucursal, producto, usuario, fecha, motivo, modalidad, unidades anteriores y posteriores cuando existen, y origen de venta con `sale_id`. Los cambios, las ventas y sus movimientos se registran en transacciones, sin permitir stock controlado negativo. No se inventaron ni retroalimentaron movimientos antiguos: el historial nuevo empieza con esta funcionalidad. Las ventas anteriores se pueden consultar mediante el endpoint histórico de ventas y los cambios previos de modalidad mediante el endpoint de modalidad; para cambios nuevos, este último y el nuevo historial muestran el mismo evento.

Se aplicó únicamente la migración aditiva `2026_12_19_000004_create_inventory_movements` en `mundo_juguete_dev`, sin reiniciar tablas ni importar datos. Las pruebas automáticas usaron SQLite en memoria: **26 pruebas PHP y 328 aserciones**, todas aprobadas. Cubren permisos, sucursales, configuración, movimientos, conteos, modos, ventas ilimitadas y controladas, historial previo, rechazo de stock insuficiente y reversión ante fallo del registro. Se probó la competencia entre venta y ajuste en MariaDB; faltan otras carreras y validar con el negocio quién puede registrar entradas y ajustes, motivos, operaciones en modo ilimitado y política de auditoría histórica. Los endpoints están en [CONTRATO_API.md](CONTRATO_API.md).

La importación temporal de los 814 productos permanece aislada y sin confirmar; la conciliación del stock por sucursal sigue pendiente. No se conectaron Google, QR ni impresión real. Tampoco se implementaron anulaciones, devoluciones, descuentos ni pagos mixtos. El contrato y las decisiones pendientes para Antigravity están en [CONTRATO_API.md](CONTRATO_API.md). No incluir credenciales, `.env`, `vendor` ni bases con datos del negocio en repositorios compartidos.

## Sprint 04 — ventas y caja

La venta en efectivo exige monto recibido, recalcula precios en servidor y registra cambio; los cierres registran conteo, efectivo esperado y diferencia. Se añadieron ingresos y egresos con motivo y responsable, consultas de sesión activa, historial de sesiones, movimientos, ventas y detalle. El efectivo esperado suma apertura, ventas e ingresos y resta egresos. El responsable de la sesión puede operar su caja; un administrador asignado puede consultar sesiones de su sucursal. Como decisión provisional, no se admite retirar más que el efectivo esperado ni operar la sesión de otra persona.

Aperturas, ventas, movimientos de caja y cierres exigen `Idempotency-Key` estable; una repetición idéntica devuelve el resultado anterior y una clave reutilizada con distinto contenido genera 409. Esta protección depende de que el cliente conserve la misma clave en los reintentos; claves distintas pueden registrar operaciones distintas. Los bloqueos y transacciones protegen sesiones, precios y stock; algunas carreras se verificaron en MariaDB/InnoDB y faltan las indicadas abajo. Los cierres y ventas anteriores mantienen en null los importes históricos que no se registraron; no se reconstruyeron datos.

Se aplicó únicamente la migración aditiva `2026_12_19_000005_register_cash_and_idempotency` a `mundo_juguete_dev`, tras comprobar que no existían tablas o columnas en conflicto. Se verificó en solo lectura que las 11 tablas involucradas usan InnoDB; esto no sustituye pruebas de concurrencia. El detalle de endpoints, límites, permisos provisionales, compatibilidad y pruebas pendientes está en [CONTRATO_API.md](CONTRATO_API.md). No se implementó QR ni integración bancaria; `qr_sales_cents` es 0 en este alcance.

Resultado PHPUnit actual: **32 pruebas PHP y 439 aserciones**, todas aprobadas en SQLite en memoria. Incluyen recibido y cambio, recálculo después de modificar precios, entradas y egresos, diferencias de cierre, permisos por sesión, reintentos y conflictos de clave, límites de importes, estados históricos desconocidos y reversión ante errores de registro. El contrato de venta cambió: `received_cents` e `Idempotency-Key` son obligatorios; también se exige la cabecera en apertura, movimientos y cierre. El script local de demostración se actualizó a ese contrato, pero no se ejecutó contra la base de desarrollo en este sprint.

### Revisión de concurrencia posterior

Se creó una base de prueba exclusiva por ejecución, con migraciones y datos sintéticos, sin conectar a `mundo_juguete_dev` ni borrar bases. En MariaDB 10.4.32 de XAMPP, InnoDB y aislamiento `REPEATABLE-READ`, pasaron cuatro escenarios: dos ventas de la última unidad; venta frente a ajuste de salida; dos solicitudes idénticas con la misma clave; y la misma clave con importes distintos. En cada uno se observaron dos procesos esperando bloqueos reales antes de liberarlos. No se requirieron cambios al código de producción.

La ejecución final usó `mundo_juguete_test_1610228df8c2cf1f`; también quedaron para revisión las bases sintéticas `mundo_juguete_test_ab0a6296f035736d` y `mundo_juguete_test_bdd9a62f3cdc79f3`. No se eliminó ninguna. Los procesos probaron controladores y servicios con solicitudes Laravel sintéticas, no HTTP ni middleware. Faltan otros intercalados y versiones de MySQL, aperturas simultáneas, cambios de precio o modalidad, cierres concurrentes, carga y fallos de conexión. Comandos y salvaguardas en [PRUEBAS.md](PRUEBAS.md). La importación temporal y el frontend no se modificaron.

## Sprint 05 — migración de productos

Se reutilizó la zona temporal: el verificador relee el Excel con `openpyxl`, comprueba integridad, hashes y equivalencia fila por fila sin escribir los archivos originales. La migración aditiva `2026_12_19_000006_catalog_import_review` se aplicó en `mundo_juguete_dev`; se preparó el lote 1 con 814 filas en tablas de revisión. Repetir la preparación reutilizó el lote y se comprobó que productos y stocks locales no cambiaron. La confirmación al catálogo responde 409 y está deshabilitada.

En esa revisión del catálogo local se observaron 814 posibles nuevos, 0 coincidencias exactas y 0 conflictos; los conteos solapables fueron 33 filas con referencias de código por revisar, 814 con revisión de precios o costos, 813 de presentaciones, 814 de imágenes y 814 de stock. Son resultados del catálogo de desarrollo en el momento de la consulta, no del sistema de producción ni una aprobación de carga. Se añadieron endpoints administrativos de vista previa y propuestas de stock con usuario, fecha y nota; cero y desconocido no implican ilimitado. Los detalles, colación y decisiones pendientes están en [IMPORTACION.md](IMPORTACION.md) y [CONTRATO_API.md](CONTRATO_API.md).

Se implementaron reportes de resumen y huellas con trazabilidad, pero la migración `2026_12_19_000007_catalog_import_reports` no pudo aplicarse a MySQL local porque la instancia dejó de arrancar. Tras recuperar y verificar la instancia se puede usar el comando protegido indicado en [IMPORTACION.md](IMPORTACION.md); hasta entonces las rutas de reportes no están disponibles. Las pruebas aisladas pasaron: **35 pruebas PHP y 514 aserciones**, tres pruebas Python de importación y una de auditoría. Las pruebas ficticias de colación en MariaDB pasaron para mayúsculas, acentos y espacios antes de la interrupción; la ampliación de reportes no pudo probarse allí.

### Incidente de la instancia local de MariaDB

Durante la prueba aislada ampliada, el proceso de MariaDB se detuvo. Los intentos posteriores de arranque fallaron: el registro señala un tablespace temporal ausente en la base sintética `mundo_juguete_test_fb75a87c5d56fde6`, creada por estas pruebas. No se ha establecido la causa del primer apagado. El servidor comparte InnoDB y recuperación con otros proyectos; no se ha comprobado la integridad lógica de sus bases, por lo que no puede asegurarse su estado. No se han cambiado puertos, IP, configuración, ni archivos originales de las bases, y no se ha activado recuperación forzada en la instancia original.

Con autorización del usuario se creó una copia física privada en Documentos: 8516 archivos de datos y el archivo de configuración, con igual número de archivos y cero diferencias SHA-256 respecto al origen mientras MariaDB estaba detenido. Esto preserva una copia del estado posterior al fallo; no demuestra que las bases sean recuperables ni equivale a una copia lógica anterior. El archivo temporal señalado tampoco existe en esa copia. El usuario autorizó un diagnóstico adicional exclusivamente sobre una segunda copia aislada, sin red; el resultado debe registrarse al concluir. Las pruebas MySQL futuras fueron restringidas a instancias dedicadas de pruebas, porque bases separadas en un servidor compartido siguen usando el mismo InnoDB.

El diagnóstico autorizado se ejecutó con MariaDB 10.4.32, `--no-defaults`, sin red y con `innodb_force_recovery=1` exclusivamente sobre una segunda copia de trabajo. Antes de iniciarlo, esa copia coincidía con la copia de emergencia en 8516 archivos y sus huellas SHA-256; no se encontraron enlaces `.isl`. El proceso terminó con código 1 sin iniciar InnoDB. El registro también notificó páginas con secuencia superior a la del registro y un error en una cabecera undo; estos mensajes no establecen por sí solos la causa original ni el alcance de los daños. El servidor sugirió un nivel de recuperación mayor, pero no se aplicó. No se probaron integridad lógica ni recuperación de las bases. La instalación original sigue detenida y la copia de emergencia permanece separada. No ejecutar migraciones, pruebas ni recuperación sobre la instancia compartida hasta evaluar una recuperación especializada de las copias.

## Continuación del Sprint 05 con SQLite ficticio

La instancia MariaDB original permanece detenida y su recuperación no está verificada. Se creó `runtime/sqlite-temporal/catalogo.sqlite` como base independiente, con todas las migraciones, incluida `2026_12_19_000007_catalog_import_reports`, y datos demo. Se preparó una fuente Excel y una zona temporal separadas, con tres filas ficticias; no son el Excel original ni `importacion_prueba.sqlite`. La configuración MySQL existente no se sobrescribió. El lanzador fija SQLite, sesión, caché y rutas de fuente en el proceso y no sobrescribe un entorno temporal existente. Instrucciones y credenciales locales en [IMPORTACION.md](IMPORTACION.md#entorno-sqlite-temporal-ficticio).

La vista previa, detalle, propuestas de stock y reportes ya existían y están disponibles con el esquema SQLite completo; la confirmación continúa respondiendo 409. Se añadió una prueba de integración que genera un Excel ficticio y usa el verificador Python real con los endpoints Laravel, sin modificar archivos fuente y sin crear productos ni stock. Resultado: **36 pruebas PHP, 525 aserciones**, con SQLite en memoria, y **3 pruebas Python** aprobadas. El servidor temporal arrancó, pero la comprobación HTTP entre procesos no pudo completarse porque la conexión local expiró en este entorno; las pruebas de endpoints se ejecutaron mediante el cliente de pruebas Laravel. MariaDB no se inició ni se probó.

Pendiente: comprobar el flujo HTTP desde el equipo local, validar en una instancia MariaDB dedicada las colaciones, migración de reportes, restricciones y concurrencia, y definir conciliación de sucursales, políticas de coincidencias y actualización, precios, presentaciones e imágenes. No se ha autorizado la carga de los 814 productos. El frontend no se modificó.

## Sprint 06 — reportes con SQLite ficticio

Se incorporaron consultas por sucursal y período para ventas por fecha, caja y cajera; productos vendidos por SKU histórico; eventos de apertura, venta en efectivo, ingresos, egresos y cierre; y movimientos de inventario con filtros. Se reutilizó la consulta existente de inventario actual, que distingue controlado, ilimitado y sin configurar. Los importes son centavos enteros y se toman de las ventas y líneas históricas. Los cierres sin dato conservan null y se cuentan como desconocidos; los totales conocidos son parciales cuando faltan datos. No se calculan utilidades ni valorización.

Las consultas financieras requieren provisionalmente administrador activo asignado a la sucursal; inventario y sus movimientos admiten cajera asignada y respetan el filtro de productos activos. En Sprint 06 los períodos usaban UTC; esta decisión fue reemplazada en Fase 2 por `America/La_Paz`, con máximo de 366 días. Se documentaron decisiones pendientes, filtrado y formato en [CONTRATO_API.md](CONTRATO_API.md). Las pruebas aisladas con datos ficticios usaron SQLite en memoria: **42 pruebas PHP, 580 aserciones**, aprobadas. Cubren fechas límite, precios históricos, totales, cierres desconocidos, sucursales, permisos, modalidades, trazabilidad, paginación y límite de enteros JSON. No se añadieron migraciones ni se aplicaron a la base temporal persistente; las pruebas migraron únicamente SQLite en memoria.

Se preparó `tools/comprobar_http_sqlite.ps1` para verificar por HTTP el backend temporal sin credenciales, según [IMPORTACION.md](IMPORTACION.md#entorno-sqlite-temporal-ficticio); resta ejecutarlo desde el PowerShell local junto al servidor. Debe validarse también el flujo de pantallas. No se inició ni consultó MariaDB y su recuperación sigue sin verificar. SQLite no sustituye pruebas futuras de colación y comportamiento de reportes en una instancia MariaDB dedicada. El Excel original y `importacion_prueba.sqlite` conservaron sus huellas; no se modificaron frontend, copias ni archivos de datos de MariaDB.

## Decisión de una sucursal y plan de unificación

El negocio confirmó una sucursal por ahora, con cuatro, seis o más cajeras simultáneas, caja y cierre individuales e inventario compartido; Laravel será el proyecto principal. Las reglas se actualizaron en [01-reglas.md](../cabana-inicio/docs/01-reglas.md). El [plan de unificación](../cabana-inicio/docs/03-unificacion-laravel.md) identifica archivos, preservación de asignaciones e historia, integración de React, pruebas y propuesta para SiteGround. Es un plan previo: todavía no se han movido archivos ni cambiado código o datos; el frontend y su integración HTTP siguen por validar. MariaDB afectado permanece detenido y sin recuperación verificada.

## Fase 1 — unificación Laravel: verificación local

La integración del plan anterior ya se implementó para pruebas: React y sus pruebas se copiaron a `resources/js/pos`, Laravel entrega `/` mediante `resources/views/pos.blade.php`, y Vite compila JavaScript, CSS y manifest desde `backend`. Se mantienen las rutas API, la sesión, CSRF e idempotencia. `frontend/` permanece intacto como respaldo y no se declara obsoleto. En Fase 2 el usuario confirmó la revisión de la entrega de Antigravity y `backend/` pasó a ser la fuente canónica. Se creó `puntos_recuperacion/codigo_pre_unificacion_20261220_120537.zip` con 158 archivos de código y documentación y huellas verificadas, sin bases ni credenciales. Las huellas de los archivos originales de `frontend/` no cambiaron durante esta tarea.

El puerto 8000 estaba ocupado por un servidor PHP anterior y no se detuvo. Se comprobó disponibilidad y se usó `127.0.0.1:8085`. El comando `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\iniciar_integrado.ps1` compila e inicia el sistema desde `backend`; la guía completa está en [ARQUITECTURA.md](../docs/ARQUITECTURA.md). La verificación HTTP real confirmó HTML, JavaScript, CSS, SQLite temporal, CSRF, login administrativo demo, sesión, sucursal y SKU ficticio. En navegador se observó la pantalla de login de React, ingreso de una cajera ficticia, panel principal, selección automática de la única sucursal y las cuatro cajas. La caja 1 ya figuraba ocupada y no se cerró; las demás aparecieron disponibles. No se abrió ni cerró caja ni se registró venta. La cuenta adicional creada exclusivamente para la prueba de navegador se desactivó después; solo se usó SQLite ficticio.

Resultados de esta integración: compilación Vite correcta, **28 pruebas React** y **42 pruebas PHP con 583 aserciones**, aprobadas. La compilación advierte que el paquete JavaScript supera 500 kB; optimizarlo queda pendiente. Se documentaron [modelo de base de datos](../docs/MODELO_BASE_DATOS.md), [relaciones ER](../docs/RELACIONES_ER.md), [sprints](../docs/SPRINTS.md) e [historias de usuario](../docs/HISTORIAS_USUARIO.md) a partir de migraciones y del modelo `User`; la SQLite temporal tiene 25 tablas, incluida `migrations`. No se crearon tablas nuevas para esta fase. QR e impresión son propuestas, no funcionalidades ni tablas existentes.

Antes de operación real faltan validación de permisos y reglas comerciales, recuperación evaluada de MariaDB, pruebas de concurrencia con una instancia InnoDB dedicada y respaldo/restauración. No se tocó el Excel original ni `importacion_prueba.sqlite`, no se desplegó y no se conectaron QR, impresoras ni Google.

## Fase 2 — ventas en efectivo y cajas con SQLite ficticio

El usuario confirmó que la entrega de Antigravity estaba revisada; se observó inactivo y `backend/` es la fuente canónica, incluyendo React en `resources/js/pos`. Se conserva `frontend/` como respaldo. Antes de editar se creó `puntos_recuperacion/codigo_pre_fase2_20261220_124729.zip` con código y documentación verificados, sin bases, credenciales ni dependencias.

El seeder exclusivo de SQLite temporal incorpora de forma repetible las cajas ficticias 5 y 6 a la sucursal demo, que ahora tiene seis; no se añadieron migraciones. La caja 1 ya estaba abierta y se respetó. Una prueba HTTP real en el puerto temporal 18085 usó otra cajera y la caja 5: verificó acceso y sucursal, SKU exacto, precios de 1, 2 y 3 unidades, apertura con fondo, efectivo recibido y cambio, repetición con idéntica clave de idempotencia, descuento controlado, registro de venta ilimitada sin cantidad inventada, ingresos, egresos y cierre con diferencia. Se crearon dos ventas y movimientos ficticios y se descontaron tres unidades demo. El proceso de prueba fue detenido al terminar; el puerto 8085 estaba ocupado y no se tocó su proceso. El comando repetible y sus efectos están en [ARQUITECTURA.md](../docs/ARQUITECTURA.md).

El POS guarda antes de enviar el cobro su clave y cuerpo exacto, asociados al usuario en el almacenamiento local del navegador, y los recupera tras recargar o cerrar y volver a entrar. Un fallo o corrupción del almacenamiento bloquea el envío; el reintento conserva la clave. Esta protección requiere el mismo perfil y almacenamiento disponible; no coordina dispositivos o pestañas ni sobrevive a la eliminación de datos locales. Ante ausencia del registro debe revisarse el historial antes de volver a cobrar. El contrato y sus límites están en [CONTRATO_API.md](CONTRATO_API.md#recuperación-de-cobro-en-el-pos-integrado).

Los reportes filtran y agrupan por días comerciales de `America/La_Paz`, convierten los límites a UTC y muestran eventos en hora local; los períodos históricos que atraviesan cambios de desplazamiento se rechazan para no agrupar incorrectamente. Las pruebas SQLite cubren el límite de medianoche. La consulta y agrupación equivalentes requieren verificación posterior en MariaDB dedicado. No se probó concurrencia real de seis cajeras ni se garantiza seguridad de operación en producción.

Las pruebas PHP aisladas con SQLite en memoria pasaron: **43 pruebas y 590 aserciones**. La suite React se ejecutó con un proceso: **31 pruebas aprobadas**; una ejecución paralela previa tuvo cuatro tiempos agotados bajo carga. Se comprobaron las huellas del Excel original y `importacion_prueba.sqlite`: no cambiaron. MariaDB permaneció detenido; su recuperación no está verificada. Continúan pendientes las reglas comerciales, las pruebas de concurrencia en motor dedicado, respaldo/restauración y la conciliación de los 814 productos. No se implementaron QR ni impresión.

La prueba HTTP anterior ejercitó la API real, mientras que las pruebas del carrito y la recuperación tras recarga usaron React con respuestas simuladas; aún falta una prueba de venta completa en un navegador real y una revisión de aceptación con el negocio. La compilación integrada de TypeScript y Vite pasó; Vite mantiene el aviso de paquete JavaScript superior a 500 kB. La caja abierta previa sigue pendiente de revisión y no fue modificada.

## Fase 3.3 — base y servicio de intentos QR

Se añadieron la migración `2026_12_20_000008_create_qr_payment_attempts`, las tablas `qr_payment_attempts` y `qr_attempt_events`, y una FK nullable y única desde `sales`. El intento conserva sesión, caja, sucursal, cajera, carrito y precios calculados en servidor, total, referencia, estado y clave; se permite uno activo por sesión. Crear y recuperar intentos no genera QR, venta, ingreso ni descuento, y no reserva inventario. La cajera asignada consulta los suyos y el administrador asignado puede consultar; se comprueban cuenta activa y sucursal. La misma clave y cuerpo reproducen el resultado; otra clave en una sesión con intento activo devuelve conflicto. La caja no se cierra mientras tenga un intento activo. Un intento `prepared` no enviado puede cancelarse mediante el endpoint idempotente y queda un evento.

El servicio dispone de transiciones internas validadas y eventos; todavía no se habilitan en HTTP la generación, confirmación, consulta bancaria, cancelación bancaria ni resolución administrativa. No se puede finalizar una venta QR en esta fase. Los eventos no se pueden modificar o borrar mediante Eloquent, pero aún falta una protección contra SQL directo y una política administrativa de auditoría. La interfaz bancaria no tiene proveedor registrado; el adaptador simulado existe únicamente en `tests/Fakes` y no se habilita en la aplicación. Los endpoints disponibles están en [CONTRATO_API.md](CONTRATO_API.md#fase-33--preparación-de-intentos-qr-sin-cobro).

La migración se probó con SQLite `:memory:` y se aplicó solamente a `runtime/sqlite-temporal/catalogo.sqlite`; una consulta de solo lectura comprobó las dos tablas vacías, la FK y `PRAGMA quick_check = ok`. Resultado de PHPUnit aislado: **49 pruebas, 650 aserciones, aprobadas**, incluidas idempotencia, recuperación de sesión, permisos, eventos, stock controlado e ilimitado y regresión de efectivo. Una primera ejecución detectó una ruta del adaptador ficticio incompatible con mayúsculas en Linux; se corrigió antes de repetir toda la suite. Falta validar concurrencia e índices en una instancia MySQL/MariaDB dedicada y comprobar la relación entre referencia comercial y abono con el banco antes de una integración real.

No se inició MariaDB, no se modificaron las copias de recuperación, el Excel ni `importacion_prueba.sqlite`; las huellas de los dos últimos permanecen iguales. No se cambió `frontend/` ni se implementaron pantalla QR, QR real, impresión o reservas. Antigravity estaba abierto, pero su estado interno no fue legible; se limitaron los cambios a backend y documentación. Esta fase no autoriza avanzar al adaptador bancario real.

## Fase 3.4 — adaptación bancaria con HTTP simulado

Los cambios aprobados de la Fase 3.3 se conservaron en `feature/qr-backend` mediante el commit `e4fe06a`; `main` y el worktree independiente de Antigravity no se modificaron. Se adaptaron los patrones del QR interno de Masa Maná mediante `BancoEconomicoAdapter`, que implementa `QrBankAdapter`, y `QrBankOperations`, con autenticación, caché cifrada de token, emisión y consulta. Las llamadas están **bloqueadas fuera de `APP_ENV=testing`**, aunque se habilite una variable, y en testing se rechaza cualquier petición HTTP sin simular. No se usaron credenciales de Masa Maná ni se llamó a servicios bancarios reales.

Se prepararon endpoints de generación, consulta e imagen con autorización. El envío se reclama tras persistir el intento y la red opera fuera de transacciones; un resultado incierto no genera otro QR automáticamente. La consulta verifica identificador QR, importe y moneda y conserva evidencia mínima y eventos, incluidos pagos informados con datos discordantes o identificadores repetidos. Los pagos observados quedan en revisión porque el banco no ha confirmado la correlación de la referencia comercial. No se implementó finalización de ventas QR ni hay ingresos o descuentos por estos intentos. Los detalles y variables sin credenciales están en [CONFIGURACION_BANCARIA_QR.md](../docs/CONFIGURACION_BANCARIA_QR.md) y [CONTRATO_API.md](CONTRATO_API.md#fase-34--adaptador-bancario-con-http-simulado).

La migración aditiva `2026_12_20_000009_add_qr_bank_response` se aplicó exclusivamente a `runtime/sqlite-temporal/catalogo.sqlite`; agregó imagen QR y fecha de última consulta. Verificación de solo lectura: migración y columnas presentes, cero intentos y `PRAGMA quick_check = ok`. Las referencias nuevas usan el formato numérico de 16 dígitos observado en el POS de referencia, pendiente de validación bancaria; los intentos preparados anteriores con otro formato no se alteran y se bloquean antes de emitir.

Pruebas: **66 pruebas PHP, 776 aserciones**, con SQLite en memoria y respuestas HTTP bancarias simuladas; **33 pruebas React** de la interfaz integrada; **4 pruebas Python** de importación/auditoría con archivos ficticios. Una ejecución intermedia detectó una prueba de bloqueo de red que conservaba un simulador anterior; se corrigió y se repitió la suite. Falta probar bloqueos/concurrencia en una instancia MySQL/MariaDB dedicada, confirmar contrato y correlación bancaria, y diseñar la futura finalización única de venta. La adaptación a operaciones reales requiere aprobación expresa y cambios al bloqueo de fase.

No se inició MariaDB, no se alteraron las copias de recuperación, el Excel original ni `importacion_prueba.sqlite`; las huellas de los dos últimos se conservaron. No se modificó el frontend ni se ejecutaron cobros reales.

## Fase 3.5 — finalización QR en pruebas aisladas

Se reutiliza el registro transaccional de ventas para finalizar un pago QR simulado y verificado con el carrito y los precios guardados. En una misma transacción se registran venta, detalle, vínculo único con el intento, movimientos y descuento de inventario controlado, y finalización del intento. Los productos ilimitados conservan sus cantidades sin inventar existencias. Los ingresos QR se informan por separado y no forman parte del efectivo esperado de caja. No se añadieron migraciones ni reservas de inventario.

La referencia comercial sigue sin garantías confirmadas por el banco: el verificador predeterminado no la acredita y tanto la finalización como las llamadas bancarias reales permanecen bloqueadas. Solo las pruebas en `testing` pueden suministrar un verificador y respuestas HTTP ficticios. Un pago confirmado sin correlación verificable, tardío o que no puede finalizar por stock u otra incidencia queda en revisión; no se ignora ni se convierte en venta. La recuperación y el reintento administrativo registran eventos y no aceptan una confirmación del frontend. No se implementaron devoluciones automáticas ni impresión.

Las pruebas automatizadas usaron datos ficticios y SQLite en memoria: **77 pruebas PHP y 867 aserciones**, **33 pruebas React** y **4 pruebas Python**, todas aprobadas. Cubren finalización única, precios históricos, stock controlado e ilimitado, efectivo separado, incidencias y recuperación tras fallo transaccional. Los escenarios de seis cajeras y la concurrencia real requieren pruebas posteriores en una base InnoDB dedicada; SQLite no demuestra ese comportamiento. También faltan la confirmación del contrato y correlación bancaria, la protección de auditoría frente a SQL directo y la aprobación para habilitar operaciones reales.

El contrato del POS y las incidencias está en [CONTRATO_API.md](CONTRATO_API.md) y la guía para Antigravity en [INTEGRACION_FRONTEND_QR.md](../docs/INTEGRACION_FRONTEND_QR.md). Los cambios permanecen en `feature/qr-backend`; no se modificaron el worktree de Antigravity ni `frontend/`. No se inició MariaDB ni se tocaron las copias de recuperación; las huellas del Excel original y de `importacion_prueba.sqlite` permanecen iguales.

## Fase 3.6 — preparación de integración QR

Se amplió la [guía de integración](../docs/INTEGRACION_FRONTEND_QR.md) con ejemplos HTTP, permisos, estados, recuperación, incidencias, propuesta de simulación visual aislada y plan de integración. Se añadieron dos pruebas de contrato para frontend con SQLite en memoria y HTTP ficticio: **2 pruebas, 76 aserciones**. La suite PHP completa aprobó **79 pruebas y 943 aserciones**. No se habilitó un simulador visual ni se modificó lógica bancaria o de ventas.

Al revisar Git, `feature/qr-backend` estaba en `a95ccd8` y `feature/ui-cabana` en `ff25f3b`, ambos worktrees limpios, sin archivos coincidentes cambiados desde el ancestro común. La finalización del trabajo de Antigravity aún requiere confirmación; no se creó el worktree de integración ni se fusionaron ramas. El banco real permanece bloqueado; no se inició MariaDB.


## Piloto de impresión — una copia

El requisito comercial cambió a un ticket automático de cliente por venta. El piloto de `feature/impresion` conserva la venta digital, crea un trabajo único y ejecuta un corte; el historial de trabajos anteriores, incluida la copia caja, no se modifica. La reimpresión individual autorizada y una segunda copia configurable quedan pendientes para la implementación definitiva. El propietario confirmó y aprobó la prueba física: venta registrada, un ticket automático sin diálogo, importes y corte correctos. El plan para la próxima sesión está en [PLAN_CONSOLIDACION.md](../docs/PLAN_CONSOLIDACION.md).

Verificación del cambio: 4 pruebas específicas del piloto, suite PHP completa de 84 pruebas y 978 aserciones, compilación Vite y 37 pruebas React aprobadas. Las pruebas automatizadas no imprimieron; posteriormente el propietario observó y aprobó la venta y un solo ticket físico. El paquete JavaScript mantiene el aviso de tamaño superior a 500 kB.


## Rama local `consolidado/propuesta-rodrigo` — revisión de calidad, interfaz y navegación

Propuesta sobre la rama consolidada, sin publicar ni fusionar. Se revisaron flujos, validaciones y robustez, y se corrigió lo encontrado:
- **Backend:** el cobro rechaza con `409 PRICE_CHANGED` y la cotización nueva si el total cambió con el carrito abierto. También se agregaron:
  - presentación guardada en `sale_lines`;
  - nota de diferencia en el cierre y cierre forzado por administración con motivo;
  - restablecimiento y cambio de contraseña;
  - idempotencia en movimientos de inventario;
  - topes de importes y cantidades;
  - normalización de texto para evitar duplicados de SKU y correo;
  - re-codificación de imágenes;
  - límite de intentos de acceso;
  - mensajes en español.

  La migración aditiva `2026_12_21_000020_qa_hardening` se aplicó solo a `runtime/sqlite-temporal/catalogo.sqlite`.
- **Frontend:**
  - identidad Cabana sin degradados y diseño adaptable a celular;
  - carrito que sobrevive a recargar;
  - fechas en hora de Bolivia;
  - montos con coma o punto;
  - desplegables con diseño propio.
- **Navegación:**
  - la cajera tiene **Vender** (abrir caja + cobrar), **Mi turno** (efectivo, ingresos, retiros y cierre) y **Productos** (precios, stock e historial);
  - administración supervisa y no vende: Panel con ventas del día y cajas en uso, Inventario, Reportes, Productos, Migración de catálogo, Incidencias QR, Usuarios (con asignación) y Sucursales y cajas.

  El servidor sigue permitiendo que un administrador asignado venda: ocultarlo es una decisión de menú pendiente de validar con el negocio.

Pruebas con datos ficticios y SQLite en memoria: **108 pruebas PHP (1 omitida) y 1279 aserciones**, y **133 pruebas React en 23 archivos**, todas aprobadas, más compilación Vite. Pruebas nuevas:
- `QaHardeningTest` (16 de integración);
- unitarias PHP de `TextInput` y `PriceChangedException`;
- unitarias React de reglas de pantalla por rol, fechas de Bolivia, borrador de carrito, última pantalla, fotos y montos;
- pruebas del Panel y de los formularios de administración.

Las pruebas Python no se ejecutaron en esta revisión. Quedan pendientes de acordar con el negocio: anulación y devoluciones, arqueo ciego y descuentos. La concurrencia real sigue requiriendo una base InnoDB dedicada.

Propuesta de migración: usar una copia de la base del sistema anterior como fuente principal y el Excel como validación. Detalle en [PROPUESTA_MIGRACION_BD_ANTERIOR.md](../docs/PROPUESTA_MIGRACION_BD_ANTERIOR.md). Pendiente de conversar; no se implementó nada. También queda pendiente definir si los precios se calculan a partir del dólar (tipo de cambio, márgenes, redondeo y aprobación); hoy son valores fijos en bolivianos.
