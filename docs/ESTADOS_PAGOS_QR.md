# Estados mínimos propuestos para QR

Estados implementados parcialmente: la finalización `completed` solo se ejercita en pruebas con correlación ficticia; el banco real y la finalización fuera de testing permanecen bloqueados. El intento no es una venta y ningún estado local demuestra por sí solo un pago bancario. El sistema conserva evidencia y no reemite a ciegas.

| Estado | Significado y transición |
| --- | --- |
| `prepared` | Intento y carrito guardados; no se ha reclamado envío. Reclamo atómico → `generating`; solo se cancela sin banco si se demuestra que no se envió. |
| `generating` | Envío reclamado y llamado fuera de transacción. Resultado válido → `pending`; resultado dudoso o interrupción → `unknown`. Un rechazo inequívoco permite `cancelled`. |
| `pending` | QR identificado; el POS consulta. Sin confirmación no hay venta. Consulta pagada verificable → guardar evidencia y finalizar; si hay impedimento → `review`. |
| `unknown` | No se sabe si fue generado o pagado. Recuperar por el identificador/referencia que admita el banco; no volver a emitir ni cobrar sin revisión. |
| `review` | Pago confirmado sin venta, pago tardío, datos discordantes, emisión/cancelación incierta o problema de caja/stock. Mostrar evidencia y motivo; la resolución administrativa se registra, sin inventar confirmación ni descartar el abono. |
| `completed` | Pago validado y una venta final registrada con stock descontado una vez. Si aparece una contradicción posterior, conservar venta y abrir revisión auditada. |
| `cancelled` | Rechazo definitivo, no envío comprobado o cancelación/no pagabilidad confirmada por el banco. Vencimiento local o webhook no bastan. Si luego llega abono, registrar evidencia y revisión. |

```mermaid
stateDiagram-v2
    [*] --> prepared
    prepared --> generating: reclamar envío
    prepared --> cancelled: no enviado comprobado
    generating --> pending: QR generado
    generating --> unknown: respuesta incierta
    generating --> cancelled: rechazo definitivo
    pending --> completed: pago validado y venta confirmada
    pending --> review: pago confirmado sin venta o conflicto
    pending --> cancelled: no pagabilidad bancaria confirmada
    pending --> unknown: consulta o cancelación incierta
    unknown --> pending: QR identificado
    unknown --> review: pago o incertidumbre requiere revisión
    unknown --> cancelled: no pagabilidad demostrada
    review --> completed: resolución autorizada y venta válida
    review --> cancelled: no pagabilidad demostrada
    cancelled --> review: abono tardío
    completed --> review: contradicción posterior, conserva venta
```

La observación de pago se guarda antes de la transacción de venta y puede representarse mediante evidencia del intento/evento, sin añadir un estado visible extra. Si el pago llega después del vencimiento, cancelación o cierre excepcional, se registra y concilia conforme a la decisión anterior; no se finaliza automáticamente. El administrador puede autorizar una resolución posterior según política aún no definida, sin modificar cierres históricos silenciosamente. El vencimiento visual debe dejar claro que el QR aún podría ser pagable. Un cambio de estado debe estar sujeto a bloqueo y autorización; nunca pasar `review` a `completed` sin evidencia bancaria y validación de inventario.

En pruebas, `review` con `payment_verified_simulated` permite finalizar; un conflicto de stock o sesión queda en `review` con `sale_finalize_failed`, conserva evidencia y admite reintento administrativo auditado. Una interrupción después de persistir evidencia puede recuperarse consultando el mismo intento. Fuera de testing no hay resolución que finalice ventas QR ni forma de declarar verificada manualmente la referencia.
