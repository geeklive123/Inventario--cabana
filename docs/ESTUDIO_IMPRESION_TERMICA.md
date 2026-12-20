# Estudio técnico: impresión térmica

## Alcance y conclusión provisional

Cabana usará Laravel alojado en SiteGround y aproximadamente seis computadoras, cada una con impresora propia. El servidor remoto no puede enviar directamente a un USB local: hace falta el navegador o un componente en cada computadora. No se instaló software, imprimió, modificó Masa Maná ni se ejecutaron pruebas físicas. Las opciones siguientes son propuestas sujetas a prueba con los modelos reales de impresora y a aprobación del propietario.

**Recomendación para evaluar:** comparar primero impresión desde navegador para obtener una alternativa manual sencilla y un piloto de agente local basado en los patrones de Masa Maná para impresión automática y seguimiento. QZ Tray es una alternativa comercialmente viable si el costo y la instalación resultan aceptables. No se elige todavía una tecnología definitiva.

| Alternativa | Impresión automática | Configuración por computadora | Costos y limitaciones |
| --- | --- | --- | --- |
| Navegador `window.print()` | Abre el diálogo; requiere intervención | Impresora y preferencias del navegador/SO | Sin software adicional de impresión; no hay confirmación fiable de salida en papel. |
| Navegador en modo kiosco | Posible con configuración local administrada | Perfil dedicado e impresora predeterminada por PC | Menor intervención; depende del navegador y configuración, puede mandar a la impresora equivocada y no confirma salida física. |
| QZ Tray | Posible mediante agente y permisos/firma | Instalación y selección local de impresora | Funciona con RAW y formatos gráficos; hay que revisar licencia, certificado, instalación y soporte de cada equipo. |
| Agente local propio, adaptado de Masa Maná | Posible mediante trabajos asignados a la PC | Un agente identificado y una impresora local por estación | Evita depender del diálogo; exige desarrollar, distribuir, proteger, actualizar y mantener el agente. |

En navegador, [`window.print()`](https://developer.mozilla.org/en-US/docs/Web/API/Window/print) abre la impresión; [`afterprint`](https://developer.mozilla.org/en-US/docs/Web/API/Window/afterprint_event) puede dispararse cuando comienza la impresión o se cierra la vista previa: no confirma que el papel haya salido. Chromium describe `--kiosk-printing` como aceptación automática de la vista previa en este [registro técnico](https://issues.chromium.org/issues/494764371). Es un mecanismo específico de navegador, no una garantía universal; validar versión y políticas Windows instaladas. El perfil kiosco debe estar dedicado al POS, con acceso y destino limitados; no activar impresión silenciosa globalmente sin evaluación.

## QZ Tray

[QZ Tray](https://qz.io/docs/getting-started) es un componente local compatible con varios navegadores y puede enviar [datos RAW](https://qz.io/docs/raw), incluidos comandos ESC/POS. Según su [FAQ](https://qz.io/docs/faq), el software es gratuito; para eliminar avisos de impresión silenciosa se requiere certificado del proveedor o implementar una raíz propia, alternativa que también exige gestión y análisis de seguridad. Su [documentación de licencias](https://github.com/qzind/tray/wiki/Licensing) describe LGPL 2.1 para QZ Tray y condiciones distintas para ejemplos y otros componentes; revisar los términos de la versión escogida y cualquier redistribución.

La página de [Premium Support](https://buy.qz.io/Premium-Support-_p_13.html) muestra **USD 749 por un año** para el producto consultado y renovación reducida; al consultarla también mostraba lista de espera. No es una cotización ni se supone que sea el único plan o el precio por computadora: confirmar con el proveedor impuestos, disponibilidad, renovación y cobertura para seis estaciones antes de comprar. Existe demostración con avisos. La gestión de firma debe proteger la clave privada en servidor y autorizar estrictamente qué se firma; jamás ponerla en React ni convertir Laravel en un firmador arbitrario. Evaluar los permisos del agente, origen autorizado, actualización y revocación.

## ESC/POS y papel

ESC/POS es una familia de comandos de impresoras térmicas, no una garantía de compatibilidad total entre fabricantes. Registrar por estación marca, modelo, interfaz USB/red, SO, driver, corte, codificación y ancho efectivo en puntos. Probar acentos, Ñ, símbolos monetarios, caracteres largos, saltos, logo y corte; un equipo puede anunciar ESC/POS sin soportar todas las funciones. Las anchuras nominales **58 y 80 mm no equivalen al ancho imprimible** ni a un número universal de columnas. Epson documenta diferencias por anchura y modelo en su [referencia ESC/POS](https://download4.epson.biz/sec_pubs/pos/reference_en/escpos/esc_asterisk.html). Configurar perfiles y verificar con papel físico; no asumir columnas o márgenes idénticos.

## Masa Maná: hechos comprobados en código

Rutas de referencia relativas a `C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release`; no se copió ni ejecutó código:

* `app/Services/ThermalPrintingService.php:88` prepara comprobantes de cliente; `:202`, `:228` y `:270` gestionan recuperación, reintento y creación con clave. `app/Actions/PrintOrderTicketAction.php:21` distingue primer intento/reimpresión y `app/Actions/ReprintPaidOrderTicketAction.php` trata la reimpresión de pedidos pagados. Sus entidades son pedidos de restaurante, no ventas Cabana.
* `app/Printing/Renderers/CustomerTicketRenderer.php:25` construye tickets ligados a `Order` y `OrderPaymentService`; requiere un renderer propio de venta/cierre para Cabana. `app/Printing/EscPosDocumentBuilder.php:11` construye comandos, usa CP850 en `:42` y corte en `:51`; debe revisarse codificación, sanitización, compatibilidad y ancho antes de reutilizarse.
* `app/Console/Commands/WorkPrintAgentCommand.php:26` consulta trabajos; `:129-154` selecciona impresora, envía y confirma o informa fallo. En `:186-213` guarda IDs locales, limitados a 500. `app/Printing/WindowsRawPrinterTransport.php:15` utiliza un archivo temporal y PowerShell para enviar RAW al spooler; `app/Providers/AppServiceProvider.php:84-87` permite transporte `file` o `windows_raw`. `routes/api.php:9-12` define claim, impreso y fallido; `app/Http/Middleware/AuthenticatePrintAgent.php:12-23` comprueba HTTPS según configuración y token por hash.
* `app/Services/PrintAgentQueueService.php:17-61` reclama bajo transacción, por **empresa y sucursal**; no filtra por caja o computadora. Un agente de la misma sucursal podría tomar un ticket destinado a otra caja si se copia tal cual. La adaptación para seis cajas necesita destino inequívoco y autorización por estación. En `:32-41` los tickets de cliente reclamados vencidos y los fallidos no se reclaman automáticamente como otros propósitos: quedan para revisión. La confirmación valida agente y claim en `:75-102`.
* Las migraciones `database/migrations/2026_08_24_200000_create_printer_settings_and_print_attempts.php:11-26` establecen una configuración por empresa/sucursal/propósito y `:32-53` registran intentos. `database/migrations/2026_08_26_120000_add_remote_print_agent_queue.php:11-39` añade agentes y datos de cola. Son tablas de **Masa Maná**, no tablas existentes de Cabana. No copiar migraciones sin rediseñar identificadores y reglas.

El diseño contiene ideas útiles, pero su estado local se guarda después del envío: si el proceso se interrumpe entre envío y registro local, no puede saber con certeza si hubo papel. La aceptación por Windows o por el agente tampoco demuestra salida física. Ningún mecanismo aquí garantiza exactamente una impresión física en todas las fallas. La revisión y reimpresión explícita deben manejar la incertidumbre.

## Venta, cierre y recuperación propuestos

Crear el trabajo de comprobante solo tras confirmar la venta en el servidor; si se elige cola, registrar una intención única en la misma transacción que la venta o mediante mecanismo transaccional equivalente. Entregar/impresionar fuera de la transacción. La falla de impresora nunca debe revertir, repetir o cobrar otra vez la venta. Para QR esto aplica solo cuando exista una venta QR confirmada; el banco real sigue bloqueado.

Reimprimir desde la venta histórica ya registrada, mostrando `REIMPRESIÓN` e identificador de venta, con usuario, fecha y motivo según política. El comprobante de cierre debe usar la sesión cerrada y sus valores históricos, distinguir efectivo físico y QR y no producir un segundo cierre. No confundir ticket con factura fiscal: requisitos fiscales quedan por confirmar.

Separar estados propuestos `pendiente`, `reclamado`, `enviado_al_spooler`, `fallido` y `resultado_incierto`; el último requiere decisión humana, no reimpresión automática ciega. Mostrar qué se sabe y conservar historial. El operador verifica impresora, papel, conexión y cola, luego solicita reimpresión explícita si corresponde. Cada estación debe tener su propio identificador autenticado, configuración de impresora y ancho; no decidir el destino solo por sucursal o por navegador no confiable.

## Seguridad, alojamiento y pendientes

HTTPS entre agente y servidor, credenciales únicas por estación, almacenamiento protegido, privilegios mínimos, revocación y rotación; controlar acceso por usuario/sucursal/caja, limitar datos en logs y no aceptar comandos RAW arbitrarios del navegador. Revisar contenido y longitud del ticket antes de generar comandos. Proteger especialmente rutas de configuración y reimpresión. El agente consulta hacia SiteGround; no se propone exponer puertos entrantes de las cajas. Las cuotas y límites de ejecución/concurrencia deben verificarse para el plan contratado: [SiteGround publica límites y recomienda controlar los recursos y cron](https://www.siteground.com/kb/fair-use-siteground-hosting). No asumir procesos persistentes en hosting compartido ni hacer depender la impresión normal de cron: una cola persistida puede atender solicitudes HTTP cortas del agente local.

Pendiente: inventario de impresoras y Windows, ancho por caja, exigencia de impresión silenciosa, formato fiscal, conectividad, cotización/licencias, mantenimiento del agente, volumen y aceptación de copias duplicadas en fallos inciertos. El [plan](PLAN_IMPLEMENTACION_IMPRESION.md) describe las pruebas futuras.
