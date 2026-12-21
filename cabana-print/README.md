# Cabana Print — piloto Windows

Estado: versión de desarrollo para pruebas locales controladas; no aprobada para producción. El ejecutable y el instalador no están firmados digitalmente. Windows puede advertir sobre el editor. No evadir controles corporativos ni distribuir como versión oficial.

## Archivos y compilación

En esta computadora los binarios se generan en `C:\Dev\Mundo-Juguete-print\cabana-print\build\CabanaPrint.exe` y `C:\Dev\Mundo-Juguete-print\cabana-print\build\Instalador-Cabana-Print.exe`. No están versionados: desde el worktree ejecute `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\cabana-print\compilar.ps1`. Requiere compilador .NET Framework 4 de Windows, WinForms y .NET Framework 4.6 o posterior para TLS 1.2. El instalador incorpora el ejecutable compilado.

## Instalación de prueba

1. Cierre cualquier instancia del agente. Ejecute el instalador como el usuario Windows que lo utilizará y confirme. Instala para ese usuario en `%LOCALAPPDATA%\Programs\CabanaPrint`, sin requerir administrador; registra su desinstalación en Windows.
2. Abra `CabanaPrint.exe` desde esa carpeta. En el backend aislado, un administrador con acceso a la sucursal crea el dispositivo en **Cabana Print**, seleccionando la caja y confirmando su contraseña. La credencial aparece una sola vez. No la pegue en chat, registros o repositorios.
3. En el agente indique el servidor HTTPS, la credencial, el nombre exacto de la cola de impresora Windows y 58 u 80 mm; pulse **Guardar y vincular**. Solo para pruebas locales se permite HTTP a `127.0.0.1` o `localhost`. El agente no acepta certificados TLS inválidos ni sigue redirecciones.
4. Opcionalmente seleccione **Iniciar con Windows**. Al cerrar la ventana queda en la bandeja; use **Salir** para terminar. La configuración, credencial y journal están protegidos con DPAPI del usuario Windows en `%LOCALAPPDATA%\CabanaPrint`. Su acceso depende del perfil Windows y no debe copiarse a otro usuario como si fuera portable.
5. **Impresión de prueba** pide confirmación y utiliza una impresora física. No utilizarla sin autorización y supervisión. En pruebas automatizadas `--test-cycle` solo admite localhost y escribe en un archivo ficticio; no usa el spooler.

## Actualización y desinstalación

Cierre el agente, ejecute un instalador nuevo y confirme; actualiza el programa y conserva los archivos protegidos. Desde Configuración de Windows desinstale Cabana Print; también puede ejecutar `%LOCALAPPDATA%\Programs\CabanaPrint\Desinstalar.exe --uninstall`. Se retiran el programa y su inicio automático, pero se conservan la configuración y el journal por seguridad y puede quedar el desinstalador. No borre el journal si hay un trabajo pendiente o incierto. Antes de retirar definitivamente una estación, revoque su credencial desde el panel.

## Seguridad y recuperación

El sondeo usa HTTPS saliente, token por dispositivo y no abre puertos entrantes. Se persiste el reclamo antes de solicitarlo. Antes de enviar a Windows se registra de manera durable que el resultado puede ser incierto. Tras una caída en ese punto, se informa `uncertain` y no se reenvía automáticamente. La aceptación por el spooler es `spooled`, no prueba salida física. Si la PC, el usuario Windows, el archivo protegido o el servidor se pierden, revisar el historial y el papel antes de autorizar una reimpresión; no borrar el estado local. El agente no registra las credenciales en archivos de log.

## Límites pendientes

`CABANA_PRINT_ONLINE_ENABLED` sigue deshabilitado por defecto. No activar contra SiteGround ni datos reales. Falta comprobar compatibilidad de migraciones, bloqueos y carreras con una MySQL/InnoDB exclusiva; el motor Docker no estaba disponible. Faltan validación física del ejecutable e instalador, pruebas de proceso con varios agentes, pruebas integrales de ventas mixtas y QR simulado a través del agente, controles administrativos adicionales y una revisión de seguridad previa a despliegue. Las pruebas de instalación no registraron el programa en Windows: solo ejercitaron extracción, actualización y conservación de un archivo de prueba en carpeta aislada. La función de reimpresión debe usarse solo después de revisar físicamente el original.
La integración Laravel local se repite con `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\cabana-print\tests\integracion.ps1`, después de compilar. Crea una carpeta nueva en `cabana-print\build`, una SQLite ficticia y un puerto localhost efímero; usa un transporte a archivo. El script requiere PHP CLI de Herd PHP 8.4 en este equipo y dependencias Composer ya instaladas. No reutiliza ni borra ninguna base anterior.
