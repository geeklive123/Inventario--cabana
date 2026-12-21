# Cabana Print online — avance de implementación

Rama independiente `feature/cabana-print-online`, iniciada en `52dfe16`. Este trabajo no está integrado ni listo para instalar o usar en producción. No se realizaron impresiones ni accesos a SiteGround o al banco.

## Implementado

* La migración aditiva del piloto local ya no limita la conexión a una ruta SQLite concreta; Laravel utiliza la conexión configurada. El piloto RAW continúa restringido al entorno local anterior. No se ejecutó la migración contra MySQL y falta comprobar la compatibilidad real en una base MySQL exclusiva de pruebas antes de integrarla o aplicarla.
* La migración aditiva `2026_12_21_000022_create_online_print_queue` define dispositivos vinculados a caja, hash de credencial y revocación, y trabajos únicos por venta/tipo. No se aplicó a una base persistente.
* `OnlinePrintQueue` es un núcleo aislado, sin controlador ni rutas y no integrado con ventas. Exige transacción para encolar, impide dos originales por venta y limita reclamos a la caja del dispositivo. Conserva trabajos inciertos sin reenvío automático. El identificador de dispositivo de este servicio aún NO es autenticación HTTP; implementar autenticación y autorización reales antes de exponerlo.
* Pruebas con SQLite en memoria: piloto local y reglas básicas de cola. No prueban bloqueos de InnoDB, resultados del spooler ni seguridad del transporte.

## Pendiente para disponer de Cabana Print

1. Completar provisionamiento y revocación auditados con credenciales individuales, autenticación de agente, HTTPS, límites, asociación caja y trazabilidad. No exponer el servicio tal como está.
2. Conectar la cola a la transacción de ventas definitivas efectivo, QR y mixtas, sin duplicar impresión ni imprimir pagos pendientes; verificar integración con el trabajo de Antigravity antes de fusionar.
3. Diseñar transiciones, recuperación de desconexión, revisión administrativa y reimpresión idempotente auditada; no reintentar un envío incierto automáticamente.
4. Implementar agente Windows, protección local de credencial, selección de impresora, perfiles 58/80 y Star, RAW validado, prueba, inicio automático e instalador. El piloto RAW existente es local y no constituye este agente.
5. Añadir estado administrativo, conexión con el frontend, pruebas integrales y seis cajas. Verificar InnoDB exclusivamente en base de prueba independiente, no en MariaDB original. Probar físicamente Star bajo supervisión y validar SiteGround solo con autorización de despliegue.

No configurar dispositivos ni ejecutar migraciones de producción hasta implementar y revisar los controles anteriores. No hay instrucciones de instalación ejecutables todavía.

Suite PHP completa con SQLite en memoria: 145 pruebas, 144 aprobadas, una omitida y 1675 aserciones. Las pruebas específicas de cola: 3 aprobadas, 14 aserciones; piloto: 5 aprobadas, 30 aserciones. No se ejecutaron pruebas físicas ni MySQL.

## Avance posterior: seguridad y API preliminar

Se incorporó gestión administrativa para dispositivos asociados a cajas de sucursales asignadas: alta, rotación y revocación exigen administrador activo y contraseña; la credencial aleatoria se entrega una vez y se guarda mediante hash. Los eventos administrativos no guardan credenciales. La API del agente usa Bearer, HTTPS fuera de local/testing, límite por solicitud, último contacto y comprobación de credencial bajo bloqueo al reclamar y cambiar estados. Endpoints: `GET /api/print-agent/connection`, `GET /api/print-agent/jobs`, `POST /api/print-agent/claim`, `POST /api/print-agent/jobs/{job}/document` y `POST /api/print-agent/jobs/{job}/transition`. El documento se consulta con `claim` y proviene de precios históricos de venta. La auditoría registra reclamo y transición, sin tokens.

La creación del trabajo desde el servicio común de ventas se habilita únicamente con `CABANA_PRINT_ONLINE_ENABLED=true`; permanece desactivada por defecto. Las pruebas incluyeron efectivo mayorista idempotente, QR simulado pendiente y confirmado, y aislamiento funcional entre seis cajas. No activar esta opción: faltan agente, seguridad y recuperación de extremo a extremo. `spooled` solo indica aceptación de la cola Windows, no impresión física. Un reclamo o envío incierto no se reenvía automáticamente.

Migraciones nuevas `000023_print_device_security` y `000024_print_job_events`, además de `000022_create_online_print_queue`; solo ejecutadas en SQLite de pruebas en memoria. No se validaron en MySQL/InnoDB y no deben aplicarse en SiteGround todavía. Suite PHP: 150 pruebas, 149 aprobadas, 1 omitida, 1781 aserciones. No se probaron carreras multiproceso, impresora física, hosting ni instalación. El entorno no tiene compilador .NET ni Inno Setup/NSIS disponibles en PATH; no se ha generado instalador.

Pendiente crítico: aplicación Windows (interfaz, DPAPI, RAW, journal persistente, bandeja, reconexión y arranque), instalador y desinstalación; reimpresiones idempotentes autorizadas y auditadas; pantalla administrativa; manejo completo de pérdida de respuesta al reclamar, recuperación y resultados fallidos; endurecimiento de límites HTTPS/proxy y revisión de concurrencia InnoDB; pruebas integradas de mixto y descuentos. La API actual es preliminar y no constituye una solución lista para producción ni permite prometer impresión física. No desplegarla ni encender la cola hasta completar y verificar esos puntos.

La recuperación preliminar de un reclamo exige que el agente genere y conserve previamente una clave aleatoria de 64 caracteres hexadecimales y repita esa misma clave si pierde la respuesta. Otro reclamo mientras exista un trabajo activo del dispositivo responde conflicto. El journal durable del agente aún no existe: la recuperación completa tras caída y la inspección física siguen pendientes. Suite repetida tras este cambio: 150 pruebas, 149 aprobadas, 1 omitida y 1793 aserciones. Docker está instalado pero su motor no está disponible, por lo que no se ejecutaron pruebas MySQL aisladas. No se usó la MariaDB original. Windows incluye IExpress, pero aún no se ha construido ni verificado ningún instalador.
