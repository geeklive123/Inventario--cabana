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

## Ejemplos HTTP para integración

Son datos ficticios; las fechas, identificadores, rutas de paginación y mensajes dependen de la instalación. Enviar cookies de sesión y, en solicitudes que modifican datos, `X-CSRF-TOKEN` obtenido de `GET /api/csrf`. Usar `Accept: application/json` y `Content-Type: application/json`. El UUID siguiente representa el **public_id**, no el ID numérico interno. Los ejemplos de `pending`, imagen y `completed` solo pueden ejercitarse actualmente con HTTP bancario simulado en pruebas automatizadas.

**Crear:** `POST /api/qr-attempts`, cabecera `Idempotency-Key: 8be4f963-3808-42bd-9d45-04ee083c1f90`:

```json
{"session_id":12,"items":[{"sku":"000A","presentation":"unit","quantity":3}]}
```

201, `Idempotent-Replay: false` (repetición exacta: `true`):

```json
{"id":"11111111-1111-4111-8111-111111111111","status":"prepared","total_cents":2400,"currency":"BOB"}
```

**Generar:** `POST /api/qr-attempts/11111111-1111-4111-8111-111111111111/generate`, cuerpo `{}`. Ejemplo de prueba, 200:

```json
{"id":"11111111-1111-4111-8111-111111111111","status":"pending","issue_code":null,"image_available":true,"expires_at":"2026-12-21T03:59:59.000000Z"}
```

**Imagen:** `GET /api/qr-attempts/11111111-1111-4111-8111-111111111111/image`, sin cuerpo. 200: bytes PNG o JPEG, `Content-Type: image/png` o `image/jpeg`, `Cache-Control: no-store, private`; no es JSON. 404 si no existe imagen accesible. Usar una petición autenticada; no construir enlaces públicos ni incluir credenciales en la URL.

**Consultar banco:** `POST /api/qr-attempts/11111111-1111-4111-8111-111111111111/check`, cuerpo `{}`. Pendiente, 200:

```json
{"id":"11111111-1111-4111-8111-111111111111","status":"pending","issue_code":null,"bank_payment_confirmed":false,"bank_reported_paid":false,"sale_id":null}
```

En revisión, por ejemplo, `status` es `review`, `issue_code` puede ser `payment_confirmed_reference_unverified` y `sale_id` permanece `null`. La combinación `bank_payment_confirmed: true` y `bank_reported_paid: true` no acredita por sí misma la referencia comercial. Para `completed` con `sale_id` consultar la venta; actualmente solo sucede en pruebas.

**Detalle:** `GET /api/qr-attempts/11111111-1111-4111-8111-111111111111`, sin cuerpo. 200 contiene el intento serializado con `public_id`, `register_session_id`, `register_id`, `branch_id`, `user_id`, `active_session_id`, `cart_snapshot` (`items` y `lines`), `total_cents`, `currency`, `commercial_reference`, `bank_qr_id`, `status`, `send_phase`, `issue_code`, `expires_at`, `last_checked_at`, `created_at`, `updated_at`, `sale`, `bank_payment_confirmed` y `bank_reported_paid`; puede incluir también el `id` interno numérico. Los campos de evidencia bancaria, claves, imagen e identificador de pago están ocultos. `cart_snapshot.lines` conserva precio unitario, unidades, SKU y modalidad histórica. El esquema de la línea procede de la cotización; consumir sus campos sin transformarlos.

Ejemplo completo de un intento recién creado (los valores de ID y fecha varían):

```json
{"id":1,"public_id":"11111111-1111-4111-8111-111111111111","register_session_id":12,"register_id":2,"branch_id":1,"user_id":3,"active_session_id":12,"cart_snapshot":{"items":[{"sku":"000A","presentation":"unit","quantity":3}],"lines":[{"product_id":5,"sku":"000A","name":"Ficticio","units":3,"unit_price_cents":800,"subtotal_cents":2400,"stock_mode":"controlled","stock_units":5,"stock_label":"5"}]},"total_cents":2400,"currency":"BOB","commercial_reference":"2612201234561234","bank_qr_id":null,"status":"prepared","send_phase":"prepared","issue_code":null,"expires_at":null,"created_at":"2026-12-20T12:34:56.000000Z","updated_at":"2026-12-20T12:34:56.000000Z","last_checked_at":null,"sale":null,"bank_payment_confirmed":false,"bank_reported_paid":false}
```

**Recuperar por sesión:** `GET /api/register-sessions/12/qr-attempts?page=1`, sin cuerpo. 200 es un paginador Laravel con `data` (intentos como el detalle, sin las banderas añadidas por el controlador de detalle), `current_page`, `first_page_url`, `from`, `last_page`, `last_page_url`, `links`, `next_page_url`, `path`, `per_page`, `prev_page_url`, `to` y `total`. Ejemplo de lista vacía con URL ilustrativa:

```json
{"current_page":1,"data":[],"first_page_url":"http://localhost/api/register-sessions/12/qr-attempts?page=1","from":null,"last_page":1,"last_page_url":"http://localhost/api/register-sessions/12/qr-attempts?page=1","links":[{"url":null,"label":"&laquo; Previous","active":false},{"url":"http://localhost/api/register-sessions/12/qr-attempts?page=1","label":"1","active":true},{"url":null,"label":"Next &raquo;","active":false}],"next_page_url":null,"path":"http://localhost/api/register-sessions/12/qr-attempts","per_page":25,"prev_page_url":null,"to":null,"total":0}
```

**Eventos:** `GET /api/qr-attempts/11111111-1111-4111-8111-111111111111/events?page=1`, sin cuerpo. 200 usa el mismo paginador; cada elemento de `data` contiene `id`, `qr_payment_attempt_id`, `user_id`, `event`, `from_status`, `to_status`, `reason` y `created_at`. Por ejemplo, el evento inicial tiene `event: "created"`, `from_status: null` y `to_status: "prepared"`.

```json
{"current_page":1,"data":[{"id":1,"qr_payment_attempt_id":1,"user_id":3,"event":"created","from_status":null,"to_status":"prepared","reason":null,"created_at":"2026-12-20 12:34:56"}],"first_page_url":"http://localhost/api/qr-attempts/11111111-1111-4111-8111-111111111111/events?page=1","from":1,"last_page":1,"last_page_url":"http://localhost/api/qr-attempts/11111111-1111-4111-8111-111111111111/events?page=1","links":[{"url":null,"label":"&laquo; Previous","active":false},{"url":"http://localhost/api/qr-attempts/11111111-1111-4111-8111-111111111111/events?page=1","label":"1","active":true},{"url":null,"label":"Next &raquo;","active":false}],"next_page_url":null,"path":"http://localhost/api/qr-attempts/11111111-1111-4111-8111-111111111111/events","per_page":25,"prev_page_url":null,"to":1,"total":1}
```

**Cancelar antes de emitir:** `POST /api/qr-attempts/11111111-1111-4111-8111-111111111111/cancel`, cuerpo `{}` y nueva cabecera `Idempotency-Key` estable. 200:

```json
{"id":"11111111-1111-4111-8111-111111111111","status":"cancelled"}
```

Solo el propietario puede cancelar `prepared`; un estado posterior se rechaza. Repetir exactamente la clave y solicitud devuelve la respuesta original con `Idempotent-Replay: true`.

**Listado administrativo:** `GET /api/admin/branches/1/qr-incidents?page=1&per_page=25`, sin cuerpo. 200 es un paginador como el anterior, con intentos `review` y `unknown` en `data`. Solo administrador asignado.

**Detalle administrativo:** `GET /api/admin/qr-incidents/11111111-1111-4111-8111-111111111111`, sin cuerpo. 200 contiene `attempt` (el mismo objeto de intento serializado descrito arriba, sin las banderas calculadas de detalle), `sale_id` (entero o `null`), `bank_reported_paid`, `bank_payment_confirmed`, `reference_verified` y `events` (paginador de eventos). No expone la evidencia bancaria íntegra.

Ejemplo de respuesta para `GET /api/admin/qr-incidents/11111111-1111-4111-8111-111111111111?page=2`, con un intento de prueba y sin eventos en esa página:

```json
{"attempt":{"id":1,"public_id":"11111111-1111-4111-8111-111111111111","register_session_id":12,"register_id":2,"branch_id":1,"user_id":3,"active_session_id":12,"cart_snapshot":{"items":[{"sku":"000A","presentation":"unit","quantity":3}],"lines":[{"product_id":5,"sku":"000A","name":"Ficticio","units":3,"unit_price_cents":800,"subtotal_cents":2400,"stock_mode":"controlled","stock_units":5,"stock_label":"5"}]},"total_cents":2400,"currency":"BOB","commercial_reference":"2612201234561234","bank_qr_id":"qr-ficticio","status":"review","send_phase":"generated","issue_code":"payment_confirmed_reference_unverified","expires_at":null,"created_at":"2026-12-20T12:34:56.000000Z","updated_at":"2026-12-20T12:35:56.000000Z","last_checked_at":"2026-12-20T12:35:56.000000Z"},"sale_id":null,"bank_reported_paid":true,"bank_payment_confirmed":true,"reference_verified":false,"events":{"current_page":2,"data":[],"first_page_url":"http://localhost/api/admin/qr-incidents/11111111-1111-4111-8111-111111111111?page=1","from":null,"last_page":1,"last_page_url":"http://localhost/api/admin/qr-incidents/11111111-1111-4111-8111-111111111111?page=1","links":[{"url":"http://localhost/api/admin/qr-incidents/11111111-1111-4111-8111-111111111111?page=1","label":"&laquo; Previous","active":false},{"url":"http://localhost/api/admin/qr-incidents/11111111-1111-4111-8111-111111111111?page=1","label":"1","active":false},{"url":null,"label":"Next &raquo;","active":false}],"next_page_url":null,"path":"http://localhost/api/admin/qr-incidents/11111111-1111-4111-8111-111111111111","per_page":25,"prev_page_url":"http://localhost/api/admin/qr-incidents/11111111-1111-4111-8111-111111111111?page=1","to":null,"total":1}}
```

**Reintento administrativo:** `POST /api/admin/qr-incidents/11111111-1111-4111-8111-111111111111/retry`:

```json
{"reason":"Stock ficticio corregido"}
```

200 en pruebas, por ejemplo `{"id":"11111111-1111-4111-8111-111111111111","status":"completed","issue_code":null,"sale_id":123}`. Fuera de `testing` devuelve 503 y no finaliza. Cada solicitud admitida en pruebas registra un evento de auditoría, incluso si la venta ya estaba finalizada. El motivo es obligatorio y no se utiliza para afirmar un pago.

**Errores:** por ejemplo, una solicitud con `items` ausente produce 422 con `{"message":"...","errors":{"items":["..."]}}`; no depender del texto traducido. Una clave reutilizada con otro cuerpo o una caja con intento activo puede devolver 409. El agotamiento de `throttle` devuelve 429: respetar `Retry-After` cuando se proporcione. Una sesión ausente devuelve 401; autorización insuficiente, 403; recurso inexistente, 404; CSRF inválido, 419. Consultas/generación bancaria bloqueadas devuelven 503 fuera de pruebas. Ante 500, timeout o desconexión, conservar la clave y recuperar por sesión; nunca afirmar que no se cobró ni emitir otro QR por el error.

## Propuesta para pruebas visuales aisladas

Sin cambiar el adaptador Laravel ni crear un interruptor de producción, Antigravity puede construir una **historia o prueba de componente** que inyecte un cliente HTTP ficticio en el ejecutor de pruebas frontend, con respuestas locales estáticas para `prepared`, `pending`, `unknown`, `review` y `completed`. Una imagen local claramente rotulada «SIMULACIÓN — SIN VALOR» debe ser un recurso de prueba; no debe reproducir ni contener datos de un QR bancario real. La historia debe quedar fuera de las rutas y compilación de producción y ejecutarse sin red, con datos ficticios y sin tocar bases persistentes. Probar visualmente expiración, recuperación, permisos, error de red, incidencia y prohibición de volver a cobrar. No hay todavía un servidor de demostración visual habilitado: acordar e implementar su aislamiento antes de usarlo, manteniendo los bloqueos de Laravel y la ausencia de credenciales. Las pruebas frontend no acreditan pagos ni concurrencia bancaria.

## Coordinación e integración propuesta

Al revisar las ramas, `feature/qr-backend` estaba en `a95ccd8` y `feature/ui-cabana` en `ff25f3b`, ambas limpias; el segundo commit menciona panel y POS, pero Git no confirma que Antigravity haya terminado. Desde su ancestro común no aparecieron archivos modificados por ambas ramas; los puntos de integración funcional son `backend/resources/js/pos/screens/PosScreen.tsx`, `DashboardScreen.tsx`, `components/AppShell.tsx`, estilos y pruebas UI frente a los endpoints, rutas, servicios y contratos QR del backend. Volver a comprobar los cambios de ambas ramas y el estado del worktree antes de integrar.

Tras confirmar que Antigravity terminó, con ambas ramas limpias y aprobación del plan, crear el worktree `C:\Dev\Mundo-Juguete-integracion` en `integration/qr-pos`, sin modificar `main`, y comprobar que el puerto 8087 esté libre antes de usarlo. Fusionar conservando commits, revisar cada cambio y resolver conflictos sin reemplazar archivos completos; ejecutar pruebas PHP, React y de contrato con SQLite ficticio, revisar accesibilidad y prueba visual aislada, y mantener el banco real bloqueado. Una rama limpia no demuestra ausencia de trabajo aún no guardado: coordinar también el estado de Antigravity. No se ha creado el worktree ni ejecutado una fusión.

Las pruebas de contrato están en `backend/tests/Feature/QrFrontendContractTest.php`; verifican estructuras, recuperación, permisos, generación y consulta con `Http::fake()` y `preventStrayRequests()`, además de imagen privada. Ejecutar desde `backend` con `php artisan test --filter=QrFrontendContractTest` cuando el PHP local esté configurado. En esta sesión se ejecutaron con PHPUnit y SQLite `:memory:`: 2 pruebas, 76 aserciones; la suite PHP completa pasó con 79 pruebas y 943 aserciones. Las pruebas de contrato automatizadas no son una verificación visual ni una prueba InnoDB.

## Avance Fase 3.7

`generate` incluye `expires_at` en UTC o `null`; el vencimiento local no prueba cancelación bancaria. Con el modal abierto y visible el POS consulta cada 15 segundos mientras está pendiente; ante error o límite 429 detiene el sondeo y muestra la opción de reintento manual. No se generan nuevos QR por un error. El POS bloquea nuevos cobros QR y efectivo mientras consulta la recuperación de intentos o si esa consulta falla, cuando la capacidad QR está habilitada. Una creación incierta requiere recuperar la sesión antes de otro QR. El servidor conserva su límite independiente; el intervalo y límite global de seis cajas requieren confirmación bancaria. La integración real sigue bloqueada.
