# Mapeo propuesto: QR interno de Masa Maná a Cabana

Este documento separa lo **existente** de lo **propuesto**. Ninguna tabla, ruta, servicio o integración QR propuesta aquí existe todavía en Cabana. Fuentes: [ESTUDIO_QR_MASA_MANA.md](ESTUDIO_QR_MASA_MANA.md), [FLUJO_QR_INTERNO.md](FLUJO_QR_INTERNO.md), [MODELO_BASE_DATOS.md](MODELO_BASE_DATOS.md) y código de `backend/`.

## Comparación de los modelos reales

| Tema | Hecho: Masa Maná, POS interno | Hecho: Cabana actual | Propuesta, sujeta a decisión |
| --- | --- | --- | --- |
| Venta | Pedido `orders` previo, pagos separados y saldo; puede haber tandas. | `sales` se inserta al cobrar; `sale_lines` conserva valores históricos (`backend/app/Services/PosService.php:62`–`90`). | Crear una operación/venta pendiente persistida con fotografía de líneas y precios, vinculable a la venta definitiva; no usar como venta pagada. |
| Dinero | Decimal exacto en `payments`, `DynamicQrIntent`; `BigDecimal`. | Enteros de centavos; `/api/sales` solo acepta `cash` (`backend/app/Http/Controllers/PosController.php:67`–`69`). | Mantener centavos; adaptar conversión exacta al formato requerido por el banco. Decidir si QR puro basta o si se necesita tabla de pagos para futuro mixto. |
| Contexto | Intento enlaza empresa, sucursal, pedido, sesión, usuario y pago. | Una venta enlaza sesión; sesión enlaza caja y cajera, y caja enlaza sucursal (`docs/RELACIONES_ER.md`). | Persistir sesión, cajera y sucursal de origen en el intento; validar consistencia y permisos, registrar caja mediante sesión. |
| Stock | Reglas de restaurante, pedido y cocina no equivalen a retail. | Stock compartido por sucursal; controlado se bloquea y descuenta al vender, ilimitado conserva unidades vendidas (`PosService.php:75`–`89`). | Resolver reserva/expiración antes de emitir y el tratamiento de un pago confirmado con stock insuficiente; nunca descontar dos veces. |
| Idempotencia | Clave por empresa, intento activo por pedido; fase de envío y bloqueo (`MM database/migrations/2026_10_27_120000_create_dynamic_qr_intents.php:32`–`50`; `app/Services/BankQrEmitter.php:19`). | `pos_requests` único por usuario/clave, ejecuta una acción local dentro de transacción (`backend/app/Services/PosIdempotency.php:26`–`34`). | Identidad duradera de operación, clave y cuerpo, unicidad y transición preparada/reclamada; no realizar llamada externa dentro de la transacción actual de `PosIdempotency`. |
| Cierre | Pago QR se reporta separado; solo efectivo genera movimiento físico (`MM app/Actions/RegisterPaymentAction.php:172`; `app/Services/CashSessionSummaryService.php:63`). | `PosService::totals` suma ventas cash y devuelve `qr_sales_cents: 0` (`backend/app/Services/PosService.php:110`). | QR confirmado suma al total QR de la sesión, nunca al efectivo esperado; definir cierre con pendientes y abonos tardíos. |
| Confirmación | Consulta servidor a banco; webhook solo despierta conciliación. | Sin proveedor QR, worker ni proceso bancario implementado. | Adaptador proveedor, consulta en segundo plano, webhook opcional como señal y consola de revisión. |

## Reutilización y adaptación

**Reutilizable como referencia, no copiado:** protocolo que encapsula `BancoEconomicoGateway`, sus validaciones de respuesta e imagen, el patrón de `BankQrEmitter`, estados, fronteras de persistencia, idempotencia, scheduler, revisión y escenarios de `tests/Feature/DynamicQrTest.php`. Sus contratos oficiales, licencias y compatibilidad se deben verificar antes de reutilizar código. El gateway actualmente referencia modelos de MM, configuración versionada, una descripción comercial específica y campos bancarios del restaurante (`app/Services/BancoEconomicoGateway.php:40`–`60`); requiere desacoplarlo y configurarlo para Cabana. No asumir que las credenciales o la cuenta de MM sirven para otro negocio.

**Rehacer o adaptar deliberadamente:** `DynamicQrAction` depende de `Order`, `Company`, `KitchenDispatch`, `CashSession`, pago mixto y servicios online; el frontend Blade/JS no es React. Tampoco trasladar tablas `online_qr_*`, cocina, delivery ni impresión. Integrar sesiones y stock mediante servicios de Cabana, preservar `/api`, CSRF y permisos, y crear interfaz React con recuperación basada en el servidor.

**Dependencias:** ambos proyectos declaran Laravel 13 y PHP 8.3; el gateway de MM utiliza HTTP Laravel y Brick Math (`MM composer.json:8`, `app/Services/BancoEconomicoGateway.php:9`). El lock de Cabana ya contiene `brick/math` 0.18.0 y `guzzlehttp/guzzle` 8.0.2 de forma transitiva (`backend/composer.lock:10`, `:644`). Decidir si usar enteros y un formateador exacto o declarar explícitamente `brick/math` al utilizarlo; no se identifica un SDK bancario adicional obligatorio en el código revisado. Un scheduler, cola y almacenamiento de locks compartidos son requisitos operativos si se adopta el diseño de MM; verificar su soporte en el despliegue real. No existe una instalación bancaria nueva en esta etapa.

## Modelo sugerido, no implementado

Nombres orientativos, sujetos a diseño y migración futura:

* `checkout_intents` y `checkout_intent_lines`: fotografía inmutable de SKU, unidades y precios, importe, responsable, sesión, versión/estado y referencia hacia venta final opcional. Permite conservar un pedido sin marcarlo vendido. Evitar duplicar una venta ante concurrencia mediante identidad y restricciones verificables.
* `qr_payment_intents`: FK al checkout, sesión, usuario y sucursal; identidad local y clave de solicitud, configuración versionada, centavos, moneda, referencia, ID bancario opcional, estado/fase, caducidad, consultas y evidencia mínima. Una emisión externa iniciada con respuesta incierta permanece bloqueada.
* `payments` si se adopta libro de pagos: FK a venta final, sesión y usuario, método, monto y estado; identidad bancaria/operación y unicidad apropiada. Alternativamente QR puro podría referirse a `sales.payment_method` con una única venta por intento. Elegir según política de pagos mixtos; no establecer ambos como obligatorios.
* `bank_settings` y `qr_reconciliation_events`: configuración versionada y auditoría de revisión/observación, con acceso mínimo y política de retención. `stock_reservations` y líneas serían necesarias solo si se aprueba reservar inventario; no se propone crear existencias negativas ni cambiar modalidad.

```mermaid
erDiagram
    BRANCHES ||--o{ REGISTERS : existente
    REGISTERS ||--o{ REGISTER_SESSIONS : existente
    USERS ||--o{ REGISTER_SESSIONS : responsable_existente
    REGISTER_SESSIONS ||--o{ CHECKOUT_INTENTS : propuesto
    USERS ||--o{ CHECKOUT_INTENTS : crea_propuesto
    CHECKOUT_INTENTS ||--|{ CHECKOUT_INTENT_LINES : contiene_propuesto
    CHECKOUT_INTENTS ||--o{ QR_PAYMENT_INTENTS : intentos_propuestos
    REGISTER_SESSIONS ||--o{ QR_PAYMENT_INTENTS : contexto_propuesto
    USERS ||--o{ QR_PAYMENT_INTENTS : responsable_propuesto
    BRANCHES ||--o{ QR_PAYMENT_INTENTS : sucursal_propuesta
    BANK_SETTINGS ||--o{ QR_PAYMENT_INTENTS : version_propuesta
    QR_PAYMENT_INTENTS ||--o{ QR_RECONCILIATION_EVENTS : evidencia_propuesta
    CHECKOUT_INTENTS o|--o| SALES : finaliza_propuesta
    SALES ||--o{ SALE_LINES : existente
    SALES ||--o{ PAYMENTS : opcional_propuesto
    QR_PAYMENT_INTENTS o|--o| PAYMENTS : opcional_propuesto
```

`SALES`, `SALE_LINES`, `REGISTER_SESSIONS`, `REGISTERS`, `USERS` y `BRANCHES` ya existen; el resto del diagrama es propuesto, incluidas las relaciones nuevas hacia ventas. La cardinalidad definitiva de pagos y reintentos depende de las reglas aprobadas.

## Seis cajeras y decisiones abiertas

La independencia se consigue asignando cada intención a una sesión y usuario, sin bloquear globalmente todas las cajas durante la llamada bancaria; referencias únicas, transacciones cortas y bloqueos por operación/sesión/stock deben probarse en un motor transaccional dedicado. El inventario es común y una cotización no reserva stock por sí sola. Si dos cajas solicitan la última unidad y ambas generan QR, un pago válido podría llegar cuando ya no quede inventario: hay que decidir si reservar antes de emitir o pasar a conciliación/alternativa, y qué hacer ante vencimiento o cancelación no confirmada. No se puede prometer entrega, devolución ni liberación automática sin reglas del banco y del negocio.

Definir además cierre con intentos abiertos, responsables de conciliación y autorización, conservación de precios y duración de reserva, pagos tardíos, duplicados y devolución, equivalencia de referencia/ID bancario, política de QR mixto, conciliación contra extractos y auditoría. La zona comercial `America/La_Paz` y la moneda requieren validación contractual. Las restricciones del proveedor sobre unicidad y autenticación no se deducen solo del código.
