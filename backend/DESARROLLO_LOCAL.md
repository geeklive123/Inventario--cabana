# Desarrollo local con XAMPP

**Documento histórico sobre el entorno MySQL anterior.** MariaDB de XAMPP está afectado y no debe iniciarse ni repararse durante esta fase. Para arrancar la integración actual con SQLite ficticio, usar [Arquitectura e inicio local](../docs/ARQUITECTURA.md#inicio-local-integrado); no ejecutar los comandos MySQL que se conservan abajo.

Según informó el usuario, MySQL de XAMPP ya tiene la base local `mundo_juguete_dev`; Laravel tiene `APP_KEY`, migraciones aplicadas y `DemoSeeder` ejecutado con una contraseña local de prueba. Desde PowerShell local el diagnóstico confirmó MySQL en el puerto 3306 y la cajera 1 inició sesión; el script detectó una sesión de caja ya abierta y se detuvo antes de vender. La comprobación completa de venta y cierre en MySQL sigue pendiente. No es necesario volver a crear la base, generar otra clave, ejecutar migraciones o repetir el seeder. Nunca usar `migrate:fresh` ni `db:wipe`.

## Iniciar el backend

Con MySQL iniciado en XAMPP, abrir PowerShell en el proyecto y ejecutar:

```powershell
cd C:\Dev\Mundo-Juguete\backend
php tools/diagnostico_bd.php
php artisan serve --host=127.0.0.1 --port=8000
```

El diagnóstico usa la configuración efectiva de Laravel, exige entorno `local`, conexión MySQL por host local y base `mundo_juguete_dev`, y consulta la base activa y el puerto sin mostrar credenciales. Si falla, no continuar con la comprobación de ventas. El servidor queda disponible en `http://127.0.0.1:8000`; mantener esa ventana abierta. Iniciar diagnóstico y servidor con el mismo entorno y configuración: el diagnóstico no puede comprobar qué configuración usa otro proceso de servidor que ya estuviera ejecutándose.

## Comprobar caja y venta en MySQL

En otra ventana PowerShell, con el servidor iniciado como se indicó y desde `backend`:

```powershell
cd C:\Dev\Mundo-Juguete\backend
powershell.exe -NoProfile -ExecutionPolicy Bypass -File ".\tools\verificar_flujo_demo.ps1" -Cajera 2
```

Este comando usa `cajera2.demo@example.test` y solicita su contraseña sin eco. La opción `-ExecutionPolicy Bypass` afecta únicamente al nuevo proceso de PowerShell y no cambia la configuración permanente. Se pueden elegir las cajeras ficticias 1 a 4 con `-Cajera`. El script comprueba la conexión y después usa HTTP con cookies y CSRF: inicia sesión, busca la sucursal y una caja demo libre, consulta `DEMO-002`, verifica precios de 1 y 2 unidades al público y 3 al mayorista, abre la caja, vende tres unidades en efectivo y la cierra. La sesión ya abierta de la cajera 1 no se reutiliza ni se cierra.

**Efecto de la comprobación:** crea una venta ficticia y una sesión de caja cerrada en `mundo_juguete_dev`. Usa el producto ilimitado para no reducir existencias; no borra datos ni reinicia tablas. El resultado esperado empieza por `CORRECTO` e indica la venta y el total en centavos. Si falla después de abrir la caja, el script informa su número de sesión: revisar su estado y las ventas registradas antes de reintentar o cerrarla manualmente; una respuesta perdida puede haber registrado una operación. El script se detiene si la cajera ya tiene una caja abierta y no reutiliza esa sesión.

Si la cajera 2 también tiene una sesión abierta, detenerse y probar `-Cajera 3` o `-Cajera 4`; no cerrar sesiones existentes para hacer esta prueba. Si todas las cajas están ocupadas, detenerse y revisar las sesiones antes de continuar. Un error 422 durante el acceso significa que no se pudo autenticar o validar la solicitud; comprobar la contraseña local y el usuario sin compartirlos. El script se guardó en UTF-8 con BOM y envía el JSON de inicio de sesión en UTF-8 para PowerShell 5.1.

Comparte solo el resultado y la etapa de cualquier error; no compartas la contraseña, cookies, token CSRF ni el contenido de `.env`. Hasta recibir el resultado no se considera verificado el flujo sobre MySQL.

## Datos de demostración

Las cuentas previstas por `DemoSeeder` son `admin.demo@example.test` y `cajera1.demo@example.test` a `cajera4.demo@example.test`, con la contraseña local establecida al ejecutarlo. El seeder es repetible y no restablece inventario, precios, sesiones ni contraseñas existentes; no hace falta repetirlo. Los productos previstos son `DEMO-001` controlado y `DEMO-002` ilimitado. Los precios pueden consultarse en la API; si no se han cambiado, respectivamente son 1000/800 y 1500/1200 centavos público/mayorista.

Para iniciar el frontend, usar el mismo origen o un proxy local `/api` hacia el backend como explica [CONTRATO_API.md](CONTRATO_API.md). La base de importación `importacion_prueba.sqlite` sigue aislada y no debe incorporarse al catálogo antes de conciliar el stock por sucursal.
