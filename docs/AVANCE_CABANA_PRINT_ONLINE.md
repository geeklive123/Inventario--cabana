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
