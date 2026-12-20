# Cabana Print — diseño técnico propuesto, Fase 4.2

**Estado:** enfoque arquitectónico aprobado; detalles y ejecución pendientes. No hay servicio Cabana Print, endpoints, tablas ni impresión implementados en esta fase. Las capacidades del hardware y controlador se validarán físicamente. Consultar [cola](MODELO_COLA_IMPRESION.md), [API](CONTRATO_API_IMPRESION.md), [instalación](INSTALACION_CABANA_PRINT.md) y [pruebas](PRUEBAS_IMPRESION.md).

## Hardware y alcance

El propietario comunica: Star Micronics BSC10UD USB, Windows 11 de 64 bits, puerto detectado `USB007`, controlador oficial `smjb10.inf` agregado manualmente con `pnputil` y paquete publicado como `oem48.inf`; el asistente oficial falló. Son datos aportados, no una comprobación de esta fase. `USB007` y `oem48.inf` son identificadores de esa instalación, no valores universales ni pruebas de que exista una cola de impresión funcional.

La [ficha Star de BSC10](https://starmicronics.com.au/wp-content/uploads/2021/01/Star-BSC10-AUS.pdf) identifica BSC10UD, emulación ESC/POS y papel 58/80 mm. Es una ficha histórica que menciona Windows anteriores; no acredita por sí sola compatibilidad oficial del paquete concreto con Windows 11. Verificar versión, firma, modelo, modo activo, ancho útil, tipografía y corte en la impresora disponible. No cambiar firmware ni ajustes físicos en esta fase.

## Arquitectura

```mermaid
flowchart LR
  POS[POS React de caja] -->|sesión y CSRF| API[Laravel en SiteGround]
  API --> DB[(Ventas, sesiones y cola propuesta)]
  AG[Cabana Print en Windows por estación] -->|HTTPS saliente autenticado| API
  AG -->|Spooler Windows / transporte local| P[Impresora USB local]
  POS -->|consulta de estado y reimpresión autorizada| API
```

Laravel identifica sucursal, caja y sesión con reglas de servidor y crea una intención de impresión por venta confirmada o apertura/cierre. Una estación previamente vinculada a esa caja reclama exclusivamente sus trabajos. El agente corre localmente y envía al spooler Windows sin diálogo del navegador. El servidor en SiteGround atiende consultas HTTPS cortas; el agente no requiere conexiones entrantes, puerto público en la caja ni procesos permanentes de servidor. El sondeo tendrá intervalo y retroceso con jitter configurables y límites del plan de alojamiento por validar. Cron puede apoyar diagnóstico, no es requisito de impresión normal.

La caja del usuario debe vincularse a una estación autorizada mediante asignación administrada en servidor, no por un nombre arbitrario que envíe React. Definir el procedimiento de asociación de sesión/estación y el cambio de equipo antes de implementar. La asignación no modifica ni reasigna datos históricos. Cada equipo tendrá configuración propia: ID, caja, cola exacta de Windows, perfil de modelo, ancho/corte, URL HTTPS, política de inicio y credencial restringida. `USB007` se registra como dato de diagnóstico; la cola por nombre, driver y puerto se comprueban por estación.

## Reutilización de Masa Maná

Revisión de solo lectura de `C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release`:

* `app/Console/Commands/WorkPrintAgentCommand.php:26,129` contiene sondeo y envío local; `app/Printing/WindowsRawPrinterTransport.php:15` envía RAW por spooler y PowerShell. `app/Printing/FileThermalPrinterTransport.php` permite salida a archivo para pruebas. Son patrones a evaluar, no código copiado ni compatibilidad probada para Star.
* `app/Services/PrintAgentQueueService.php:17` reclama por empresa/sucursal, sin filtrar estación/caja. **Debe adaptarse** para impedir que otra de las seis máquinas capture el trabajo. `app/Http/Middleware/AuthenticatePrintAgent.php:12` y `routes/api.php:9` muestran autenticación de agente y claim/resultado, sujetos a rediseño y revisión de seguridad.
* `app/Printing/EscPosDocumentBuilder.php:39` usa CP850 y `:49` agrega corte; `CustomerTicketRenderer.php:25` depende de pedidos y pagos de restaurante. Cabana necesita renderizadores para sus `sales`, `sale_lines` y `register_sessions`; validar comandos y sanitizar contenido antes de cualquier RAW. Revisión de derechos y dependencias antes de reutilización.
* El agente de referencia guarda los IDs locales después de enviar (`WorkPrintAgentCommand.php:144-145,208`); una caída entre ambas operaciones produce resultado incierto. La impresión aceptada por el spooler tampoco prueba salida física. No prometer impresión física exactamente una vez.

## Documentos y consistencia

1. Una venta de efectivo se imprime solo tras estar registrada; QR solo si existe venta definitiva y pago verificado por el backend. El estado pendiente o `review` del intento no produce comprobante de venta. **QR real permanece bloqueado**, y la impresión no modifica ese bloqueo.
2. Apertura usa sesión abierta y fondo persistido. Cierre usa la sesión cerrada, efectivo esperado y contado, diferencia, ingresos/egresos y totales por método; QR nunca se suma al efectivo físico. Datos históricos desconocidos se muestran como desconocidos, no como cero.
3. Crear la intención única junto al cambio comercial mediante transacción corta u outbox transaccional; el envío ocurre después del commit. Si falla la impresora, la venta ya confirmada permanece. Si falla la escritura de la base dentro de la transacción, no existe confirmación comercial y debe recuperarse idempotentemente: no confundir esta situación con fallo de impresora. Definir recuperación de trabajos ausentes para fallos operativos sin recrear ventas.
4. Guardar fotografía versionada o datos inmutables suficientes para reproducir importes, SKU como texto, fecha comercial `America/La_Paz`, cajera, sucursal, caja y método. El comprobante de cierre debe reflejar datos del cierre y política de histórico pendiente de definición. No almacenar credenciales ni datos bancarios completos.
5. Reimpresión autorizada sobre el documento existente, como trabajo distinto con marca visible `REIMPRESIÓN`, motivo y responsable; no crea venta, cobro, descuento ni cierre. Reintentos idempotentes de la solicitud de reimpresión deben devolver el mismo trabajo. Repetir una operación comercial tampoco debe originar otra impresión original.

## Recuperación y seguridad

La cola registra `pending`, `claimed`, `dispatching`, `spooled`, `failed_before_send`, `uncertain` y resolución administrativa; definiciones en el modelo. El agente registra de forma durable la intención de envío antes de tocar el spooler. Ante caída después de iniciar envío, vencimiento de reclamo o ausencia de confirmación, tratar como incierto; no reimprimir a ciegas. Un administrador revisa papel y cola Windows y autoriza una nueva copia si corresponde. La aceptación por spooler se llama `spooled`, nunca `impreso físicamente`.

Propuesta: credenciales diferentes por estación, asociadas a sucursal/caja, provisionamiento y revocación auditados, protección con mecanismos del sistema, TLS validado, mínimos privilegios, límites de frecuencia, mensajes limitados, correlación de reclamos y lista de impresoras permitidas. El navegador no envía bytes RAW ni credenciales del agente. Evitar datos de clientes en logs y secretos en repositorio. Ejecutar el agente automáticamente con Windows mediante servicio o tarea administrada con cuenta dedicada: decidir tras piloto cómo accede a la cola USB y perfil de usuario; no ejecutar como administrador permanente. Sincronización horaria, protección de archivos y actualizaciones verificadas requieren diseño de despliegue.

Riesgos pendientes: selección exacta del driver y lenguaje RAW, compatibilidad Windows 11, sincronización de asignaciones, caída entre spooler y confirmación, duplicados físicos inevitables en ciertos fallos, carga SiteGround, concurrencia InnoDB y normativa fiscal. La aprobación de este diseño no activa el banco ni aprueba impresión en producción.
