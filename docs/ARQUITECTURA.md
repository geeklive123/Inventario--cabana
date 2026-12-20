# Arquitectura actual — Importadora Cabana

## Estado y alcance

Laravel en `backend/` es la aplicación principal y la **fuente canónica de desarrollo**, tras la confirmación del usuario de que la entrega de Antigravity fue revisada. La interfaz existente se copió a `backend/resources/js/pos/` y sigue siendo React 19 + TypeScript; no se convirtió a Blade. `backend/resources/views/pos.blade.php` solo proporciona el contenedor y carga los recursos compilados. `frontend/` se conserva sin modificar como respaldo; los nuevos cambios de frontend se realizan en `backend/resources/js/pos/`. El proyecto no está listo para operar con dinero real ni desplegado.

## Componentes

1. El navegador abre `/`; Laravel entrega la vista y los recursos de `public/build`. Vite 6 produce `manifest.json`, JavaScript y CSS; Blade los carga con `@vite`. Se usa un único `backend/package.json` y `backend/package-lock.json` para esta integración. La compilación utiliza Vite y su manifest sin `laravel-vite-plugin`; `npm.cmd run dev` recompila en observación, sin HMR, y requiere recargar el navegador.
2. React mantiene navegación en memoria y consulta `/api/*` en el mismo origen. `resources/js/pos/api/client.ts` conserva cookies de sesión, token CSRF e `Idempotency-Key`. Los controladores y servicios de Laravel validan permisos, precios, sesiones de caja y stock; la presentación no sustituye esas validaciones.
3. La autenticación usa sesión web Laravel; `users.role` distingue `admin` y `cashier`, y `branch_user` controla asignaciones. Con exactamente una sucursal asignada, la interfaz la selecciona sin pedir elección. Con cero muestra falta de acceso; con varias exige selección y revisión. Una venta incierta ya iniciada conserva su contexto para reintentar sin cambiar de sucursal.
4. Una sucursal reúne varias cajas y un inventario compartido. Cada sesión tiene caja y responsable; el servicio comprueba que la caja y la persona no tengan otra sesión activa. No hay límite fijo de cuatro cajas. Las pruebas de concurrencia necesarias para el motor definitivo siguen pendientes.
5. El entorno actual usa solo `backend/runtime/sqlite-temporal/catalogo.sqlite` y fuentes de importación ficticias. La confirmación de importación continúa bloqueada. El MariaDB de XAMPP afectado está detenido y su recuperación no está verificada.

## Inicio local integrado

Desde PowerShell 5.1 en el equipo preparado, un único comando compila y arranca Laravel en `127.0.0.1:8085`; comprueba primero que el puerto esté libre y no detiene procesos existentes:

```powershell
cd C:\Dev\Mundo-Juguete\backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\iniciar_integrado.ps1
```

Abrir `http://127.0.0.1:8085/` y detener el servidor con Ctrl+C. Para otro puerto disponible, añadir `-Puerto 8086`. El entorno temporal ya está inicializado en esta computadora; no ejecutar `init` de nuevo. Se necesita PHP con extensiones de Laravel y SQLite, Node y dependencias npm. En otra copia, instalar dependencias con `npm.cmd ci` cuando la red y el entorno estén disponibles; esto no requiere ejecutar migraciones.

El usuario demo es `admin.demo@example.test` y la clave local generada puede consultarse desde PowerShell con `Get-Content .\runtime\sqlite-temporal\clave-demo.txt`. No compartirla ni usarla fuera de esta base ficticia. Para la función ficticia de preparación del catálogo, configurar antes de arrancar `MUNDO_JUGUETE_IMPORT_PYTHON` con un Python que tenga `openpyxl`; no es necesario para visualizar el login ni operar el demo básico. Más detalles en [IMPORTACION.md](../backend/IMPORTACION.md).

En otra ventana, sin imprimir credenciales:

```powershell
cd C:\Dev\Mundo-Juguete\backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\tools\comprobar_integracion_http.ps1 -Puerto 8085
```

La comprobación revisa HTML, recursos, salud SQLite, CSRF, login administrativo ficticio, sesión, sucursal y SKU; no realiza una venta. El puerto 8000 estuvo ocupado por un PHP anterior y no se detuvo. El servidor incluido es de desarrollo, no una configuración de producción. `backend/.env` no se sobrescribe; el lanzador fija SQLite para su proceso y rechaza `bootstrap/cache/config.php` o `public/hot` existentes para evitar configuración accidental.

## Pruebas y límites

`npm.cmd test` ejecuta Vitest sobre React; `npm.cmd run build` valida TypeScript y compila. Las pruebas PHP se ejecutan en SQLite `:memory:` con las salvaguardas de [PRUEBAS.md](../backend/PRUEBAS.md). En el entorno de trabajo se usa la adaptación de `is_readable` descrita allí. El flujo real HTML/JS/CSS y acceso de cajera se comprobó localmente en 8085; no se abrió ni cerró ninguna caja durante la prueba.

No se han validado concurrencia real de 4–6 cajeras en el motor de despliegue, SiteGround, recuperación de MariaDB, integración bancaria, QR o impresión. Antigravity estaba inactivo y el usuario confirmó que su última entrega fue revisada; desde entonces `backend/` es la fuente canónica. Coordinar futuros cambios simultáneos y conservar `frontend/` como respaldo.

En el POS, una venta pendiente se guarda por cuenta en el almacenamiento local del navegador antes del envío y se reintenta con el mismo cuerpo y clave de idempotencia. La recuperación requiere el mismo navegador y perfil; no coordina pestañas o dispositivos ni sobrevive al borrado de sus datos. Los reportes usan fechas comerciales de `America/La_Paz`; los registros se almacenan en UTC.

Para volver a comprobar caja y ventas ficticias por HTTP, iniciar el sistema integrado como se indicó arriba y, desde otro PowerShell en `backend`, ejecutar `python .\tools\verificar_fase2_http.py --execute --port 8085` con el puerto realmente elegido. El script verifica que el destino anuncie SQLite temporal, usa `cajera2.demo@example.test`, exige que la caja demo 5 y esa cajera estén disponibles y no reutiliza ninguna sesión. Cada ejecución crea ventas y movimientos ficticios, descuenta tres unidades demo y cierra únicamente la sesión que abrió. Si falla tras abrir, informa la sesión y no la cierra automáticamente; revisarla antes de repetir. No usarlo con datos reales.
