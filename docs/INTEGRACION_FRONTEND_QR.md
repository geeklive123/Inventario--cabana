# Integración frontend QR — contrato para Antigravity

## Estado y límites

El backend de `feature/qr-backend` contiene los endpoints descritos aquí. **El banco real y la finalización QR fuera de pruebas siguen bloqueados.** Solo las pruebas automatizadas inyectan un verificador ficticio de referencia comercial; no existe un interruptor de frontend ni una variable que habilite ese verificador. No desplegar una pantalla de cobro real hasta validar el contrato bancario, la concurrencia y la homologación. No se necesita impresión en esta fase.

Todas las rutas usan la sesión y cookies Laravel existentes; obtener CSRF mediante `GET /api/csrf` y enviarlo como en el cliente actual. Cajera activa y asignada para sus cajas; administrador activo asignado para incidencias. SKU se conserva como texto y dinero se representa en centavos enteros. Las respuestas de error siguen el contrato Laravel: 401 sesión, 403 permiso, 404 recurso no visible/inexistente, 409 conflicto, 422 validación, 429 límite, 503 integración bloqueada y 500 fallo no confirmado. Un error de red o 500 tras solicitar un cobro **no prueba que no exista**.

## Venta QR

1. Usar la caja propia abierta y `/api/quotes` para la cotización. `POST /api/qr-attempts` requiere `Idempotency-Key` y cuerpo:

```json
{"session_id":12,"items":[{"sku":"DEMO-001","presentation":"unit","quantity":3}]}
```

Responde 201 `{id,status,total_cents,currency}`, inicialmente `prepared`. El servidor recalcula y guarda la fotografía; no reserva ni descuenta stock. Repetir la misma clave y cuerpo recupera la respuesta original; una segunda clave mientras haya intento activo devuelve 409. Tras pérdida de respuesta, consultar primero la sesión para encontrar el intento, incluso desde otro dispositivo autorizado.

2. `POST /api/qr-attempts/{id}/generate` reclama y solicita la emisión. En esta fase solo funciona en pruebas con proveedor HTTP simulado; fuera de testing responde 503. Repetir sobre un intento ya iniciado devuelve su estado sin generar otro. Si responde `pending` e `image_available:true`, consultar `GET /api/qr-attempts/{id}/image` con la sesión; la imagen es privada y no se almacena en caché pública. `unknown` o un error de red exige revisar, no emitir otro QR.

3. Mientras la cajera espera, `POST /api/qr-attempts/{id}/check` solicita al backend la consulta bancaria, con límites y retroceso ante 429. No enviar `paid`, importes o referencias como prueba: el servidor no los utiliza como confirmación. El flujo interactivo no depende de cron. Respuesta:

```json
{"id":"qri-ficticio","status":"completed","issue_code":null,"bank_payment_confirmed":true,"bank_reported_paid":true,"sale_id":123}
```

`completed` y `sale_id` solo se obtienen actualmente en las pruebas con verificador ficticio. `bank_reported_paid:true` indica que el banco informó un pago, incluso si hay discordancia; `bank_payment_confirmed:true` indica coincidencia de QR, importe y moneda, **no demuestra por sí solo la correlación comercial**. `review` significa no entregar como venta final sin revisar. Si hay un pago informado o confirmado en revisión, no volver a cobrar ni asumir que el cliente no pagó.

4. Recuperar el detalle mediante `GET /api/qr-attempts/{id}`; devuelve `public_id`, estado, carrito guardado, banderas y relación `sale` cuando existe. `GET /api/register-sessions/{session}/qr-attempts` lista intentos de una sesión con paginación; `GET /api/qr-attempts/{id}/events` lista eventos. `GET /api/sales/{sale_id}` muestra la venta y precios históricos. No reconstruir un carrito nuevo para reintentar un pago dudoso.

`POST /api/qr-attempts/{id}/cancel` exige `Idempotency-Key` y solo cancela `prepared` si no se envió. Los intentos enviados o inciertos no pueden cancelarse localmente sin evidencia bancaria. El cierre `POST /api/register-sessions/{session}/close` devuelve 409 si existe intento activo. `qr_sales_cents` suma ventas QR finalizadas; no se añade a `expected_cash_cents`.

## Estados y atención

| Estado | Interfaz recomendada |
| --- | --- |
| `prepared` | Intento creado, aún sin QR. |
| `generating` | En curso; no reenviar automáticamente. |
| `pending` | Mostrar imagen disponible y consultar con el intervalo permitido. |
| `unknown` | Resultado incierto: conservar identidad, consultar estado y pedir revisión. |
| `review` | Atención administrativa. Mostrar que puede existir pago, sin cobrar nuevamente. `sale_finalize_failed` indica que no pudo completarse la venta. |
| `completed` | Venta creada; consultar detalle por `sale_id`. |
| `cancelled` | Cancelación confirmada/no envío; un abono posterior requiere revisión. |

La falta de stock al confirmar genera `review`, conserva evidencia y no registra una venta parcial. Una interrupción después de guardar evidencia puede recuperarse con la misma consulta; un error de base de datos no debe motivar otra emisión. El precio del QR confirmado proviene del carrito guardado, aunque el catálogo cambie.

## Administración y reportes

* `GET /api/admin/branches/{branch}/qr-incidents?page=1&per_page=25`: intentos `review` o `unknown` de sucursal asignada.
* `GET /api/admin/qr-incidents/{id}`: intento, banderas de evidencia, venta opcional y eventos paginados. No entrega credenciales ni respuesta bancaria íntegra.
* `POST /api/admin/qr-incidents/{id}/retry` con `{"reason":"Inventario corregido"}` registra el intento de resolución y vuelve a aplicar la finalización **solo si la evidencia ya está verificada**. Es seguro repetirlo: no crea una segunda venta; cada solicitud deja un evento. Fuera de testing devuelve 503 mientras falte garantía bancaria. No implementa devolución ni permite marcar manualmente un pago confirmado.
* `GET /api/branches/{branch}/reports/sales` agrega `summary.cash_cents` y `summary.qr_cents`. `GET /api/branches/{branch}/reports/cash` agrega `summary.qr_sale` y admite filtro `type=qr_sale`; ese importe se presenta separado del efectivo físico.

El contrato está listo para coordinar pantallas futuras, pero aún faltan validación bancaria real, una política de conciliación/devolución y pruebas de concurrencia en InnoDB. No modificar el worktree de backend mientras se trabaja la interfaz; coordinar integración por ramas.
