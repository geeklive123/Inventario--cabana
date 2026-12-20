# Modelo mínimo simplificado de QR — propuesta

**No implementado; reemplaza el modelo anterior de checkouts y reservas.** No se crean pedidos, ventas pendientes, reservas, tabla genérica de pagos ni líneas QR separadas. Se reutilizan `sales`, `sale_lines`, `register_sessions`, `registers`, `users`, `branches`, `stocks`, `inventory_movements` y `pos_requests`, con adaptaciones. El carrito se conserva como fotografía validada en el intento, no como una venta.

## Número de tablas nuevas

**Mínimo funcional: una tabla nueva `qr_payment_attempts`**, más una columna nullable y única en `sales`. En ella caben la identidad, contexto, carrito JSON, importes, estado, información bancaria mínima y resultado. `sales.payment_method='qr'` identifica el ingreso; no se requiere tabla adicional de pagos para QR puro. Debe usarse almacenamiento existente para configuración y secretos de forma apropiada, sin asumir que la configuración bancaria de Masa Maná esté disponible.

**Recomendación para mantener una auditoría administrativa completa y repetible: dos tablas nuevas**: `qr_payment_attempts` y `qr_attempt_events`. La segunda guarda cada observación relevante y resolución con actor, fecha y motivo de forma append-only. Con solo una fila de intento se podría guardar el último resultado, pero no un historial completo de varias decisiones sin implementar otro mecanismo de auditoría verificable. El mínimo de una tabla depende de que ese historial no sea requisito o se provea mediante infraestructura existente; para conservar la resolución auditada solicitada anteriormente se propone la segunda. Ninguna tabla se crea en esta etapa.

| Tabla o cambio propuesto | Campos esenciales y restricciones |
| --- | --- |
| `qr_payment_attempts` | `id`, `public_id` único, `register_session_id`, `user_id`, sucursal derivada de caja o `branch_id` validada, `request_key`, huella del cuerpo, `cart_snapshot` JSON con SKU texto, producto, unidades, presentación/factor, precio y subtotal, `total_cents`, `currency`, `commercial_reference`, `bank_qr_id` nullable, identidad bancaria de abono nullable con ámbito, `status`, `send_phase`, vencimiento, fechas, motivo y evidencia normalizada mínima. FK y restricciones apropiadas; clave única por usuario/solicitud y referencia única. |
| `qr_attempt_events` | `attempt_id`, tipo, actor nullable para proceso, fecha, motivo y metadatos mínimos de consulta o resolución. FK y escritura append-only; no guardar credenciales ni respuesta bancaria completa. |
| `sales.qr_payment_attempt_id` | Nueva FK nullable con `UNIQUE`, una venta como máximo por intento. Ventas históricas y en efectivo conservan null. La venta se consulta por esta FK; no duplicar el vínculo como fuente de verdad en el intento. |

El ID de QR y la identidad bancaria del abono deben tener restricciones únicas con el ámbito que confirme el banco; no suponer que el ID de transacción bancaria sea la referencia comercial. Las observaciones repetidas del mismo intento son admisibles. La colisión de un abono con otro intento se registra para revisión, no crea segunda venta; si ya se finalizó una primera venta no se borra. Si no existe identidad/correlación verificable conforme al contrato bancario, no finalizar automáticamente. Validar semántica de `NULL`, índices y claves en el motor final.

Se propone una sola operación QR no resuelta por sesión: una columna de ocupación nullable y única en el intento, con el ID de sesión mientras esté activo. Se libera solo al completar o mediante resolución administrativa explícita, sin borrar evidencia ni confundir liberación con cancelación bancaria. Ayuda a descubrir el cobro desde otro dispositivo y a reducir duplicados con claves distintas, pero no identifica mágicamente una misma compra entre cajas. Decisión y excepción sujetas a aprobación.

```mermaid
erDiagram
    BRANCHES ||--o{ REGISTERS : existente
    REGISTERS ||--o{ REGISTER_SESSIONS : existente
    USERS ||--o{ REGISTER_SESSIONS : responsable
    REGISTER_SESSIONS ||--o{ QR_PAYMENT_ATTEMPTS : propuesto
    USERS ||--o{ QR_PAYMENT_ATTEMPTS : solicita
    QR_PAYMENT_ATTEMPTS ||--o{ QR_ATTEMPT_EVENTS : auditoria_recomendada
    QR_PAYMENT_ATTEMPTS o|--o| SALES : vinculo_unico_propuesto
    REGISTER_SESSIONS ||--o{ SALES : existente
    SALES ||--|{ SALE_LINES : existente
    BRANCHES ||--o{ STOCKS : existente
    PRODUCTS ||--o{ STOCKS : existente
    SALES ||--o{ INVENTORY_MOVEMENTS : existente
```

## Integridad de la venta

Una única transacción local bloquea la sesión, después el intento y luego productos y stocks pertinentes en orden estable; comprueba nuevamente cantidad, modo y contexto, usa los precios fotografiados, inserta `sales` con FK única, `sale_lines`, movimientos y descuentos y marca el intento finalizado. El orden completo debe armonizarse con la autorización/idempotencia y las operaciones de inventario existentes antes de implementar. Ante cualquier fallo se revierte todo lo local; la evidencia de pago se guardó antes, en commit propio. Si el pago bancario fue confirmado pero la venta no puede terminar, estado de revisión, ingreso **bancario observado** separado del ingreso por venta y sin sumar ninguno al efectivo esperado. No contar una observación como venta registrada ni perderla en reportes de conciliación.

`pos_requests` ayuda a repetir solicitudes con la misma clave y cuerpo, pero hoy abre una transacción en torno al callback. La emisión/consulta bancaria debe realizarse después de su commit. El carrito guardado se valida y calcula en servidor: no aceptar precios o totales aportados por el cliente como definitivos. Sin reservas, las existencias visibles siguen disponibles para todas las cajas hasta el descuento final.
