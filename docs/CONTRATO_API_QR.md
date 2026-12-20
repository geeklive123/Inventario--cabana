# Contrato API QR simplificado — propuesta, no implementada

No modifica el [contrato vigente](../backend/CONTRATO_API.md). Valores ficticios; importes JSON enteros en centavos, SKU texto, moneda BOB provisional y fechas ISO 8601 UTC. Las rutas mantienen sesión Laravel, CSRF en escrituras, permisos y asignación de sucursal. Los nombres exactos y códigos quedan sujetos a aprobación.

## Crear y recuperar

* `POST /api/qr-attempts` exige `Idempotency-Key` con reglas actuales y `{"session_id":12,"items":[{"sku":"DEMO-001","presentation":"unit","quantity":3}]}`. La sesión debe estar abierta y pertenecer a la cajera activa. Laravel vuelve a calcular precios, verifica stock disponible en ese momento y guarda el intento y carrito antes de emitir. No reserva ni descuenta stock. Nunca confiar en un total enviado por cliente.
* Una repetición de la misma clave y cuerpo devuelve el mismo intento; si cambia el cuerpo u operación, 409. Una clave distinta no debe saltar la política propuesta de un intento no resuelto por sesión. Ante timeout, recuperar el intento persistido antes de intentar otro cobro. Si generación queda incierta, no generar otro QR automáticamente.
* `GET /api/register-sessions/{session}/qr-attempts?status=unresolved` lista intentos pendientes de esa sesión autorizada, paginados. `GET /api/qr-attempts/{id}` devuelve detalle; la cajera asignada recupera sus intentos desde otro dispositivo tras autenticarse. Administrador asignado puede consultar y resolver; otra cajera no accede. Permitir descubrir la sesión histórica propia para recuperación tras un cierre excepcional.

Ejemplo de estado local, sin incluir secretos ni imagen:

```json
{"id":"qri_demo_01","session_id":12,"branch_id":1,"cashier_id":8,"status":"pending","total_cents":2400,"currency":"BOB","bank_payment_confirmed":false,"sale_id":null,"image_available":true,"issue_code":null,"lines":[{"sku":"DEMO-001","units":3,"unit_price_cents":800,"subtotal_cents":2400}]}
```

`sale_id` se obtiene de la FK única propuesta en `sales` y solo existe si la venta quedó confirmada localmente. `bank_payment_confirmed:true` con `status:review` significa dinero confirmado, venta aún no finalizada; debe mostrarse con claridad y no tratarse como venta. `GET /api/qr-attempts/{id}/image` entrega la imagen a usuarios autorizados sin caché pública; si no está disponible se informa sin generar otro QR.

## Sondeo normal y recuperación

* `POST /api/qr-attempts/{id}/check` solicita consulta bancaria síncrona o limitada al tiempo permitido por el servidor y devuelve el último estado conocido. El POS lo repite mientras la cajera espera, con un único envío activo por intento, pausa/retroceso ante errores o 429 y tiempos acordados con el banco; no usa cron para el cobro normal. Si hay una consulta simultánea, devolver estado actual y `next_check_at` o una respuesta 202, sin llamar varias veces al banco. `GET` del intento por sí solo lee estado local.
* La consulta de Laravel valida respuesta bancaria, estado, importe, moneda e identificadores; correlaciona la referencia por un campo o relación **confirmada por el banco**, aún por definir. Solo entonces puede finalizar la venta. Nunca recibir `paid:true` del cliente como prueba.
* `POST /api/qr-attempts/{id}/cancel` solicita cancelación; hasta obtener confirmación de no pagabilidad, un timeout queda incierto y no habilita otro cobro automáticamente. Vencer localmente no equivale a cancelación.
* `POST /api/qr-provider/webhook` es opcional y se diseñará con las condiciones acordadas con el banco. Actúa únicamente como señal para solicitar consulta independiente, no marca un pago como confirmado. Un proceso programado puede buscar intentos antiguos como recuperación complementaria, sin requisito de cron para el flujo interactivo.

## Revisión y cierre

* `GET /api/admin/branches/{branch}/qr-reviews` y `GET /api/admin/qr-attempts/{id}/events`: solo administrador activo asignado. Muestran pagos confirmados no finalizados, estado incierto y eventos; no credenciales ni respuestas bancarias completas.
* `POST /api/admin/qr-attempts/{id}/resolution` exige clave idempotente, versión del intento, motivo, evidencia y autorización para la acción definida. Registrar actor y fecha. La política de devolución, entrega posterior o excepción de cierre debe aprobarse antes de implementarse; no crear automáticamente una venta con stock insuficiente ni descartar el abono.
* Como propuesta mantenida de la fase anterior, `POST /api/register-sessions/{id}/close` responde 409 si hay intentos pendientes o inciertos, salvo resolución administrativa auditada. Cierre y finalización deben serializar por sesión; un pago posterior a cierre excepcional se registra para revisión sin alterar el arqueo histórico.
* La sesión y reportes exponen ventas QR finalizadas separadas de efectivo. Un abono confirmado sin venta aparece en revisión/conciliación y no se suma al efectivo físico ni se presenta como venta final.

Errores previstos: 401 no autenticado, 403/404 sin acceso, 409 clave/estado/sesión en conflicto, 422 carrito o stock inicial inválido, 429 límite de consulta, 503 proveedor/infraestructura indisponible. Un error o timeout tras el envío no demuestra que el banco no haya procesado el intento.
