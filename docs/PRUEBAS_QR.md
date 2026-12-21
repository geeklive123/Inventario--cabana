# Pruebas propuestas para QR simplificado

Las pruebas de la Fase 3.4 usan HTTP bancario simulado y SQLite en memoria; el listado siguiente incluye pruebas futuras que todavía no se han ejecutado. No consultar el banco real ni iniciar la MariaDB compartida. SQLite prueba comportamiento funcional, pero no demuestra bloqueos del motor final. Para carreras se necesita una instancia transaccional dedicada y exclusivamente de prueba.

La suite `tests/Feature/QrBankAdapterTest.php` cubre autenticación simulada, emisión, estado pendiente, pago observado, importe/moneda/QR distintos, identificador de abono repetido, caducidad, timeout, interrupción, token vencido, recuperación tras imagen inválida, permisos y bloqueo fuera de testing. En Fase 3.5 añade finalización exitosa con un verificador ficticio, precios público y mayorista, ilimitado, falta de stock, rollback, recuperación y reintento auditado, idempotencia y separación de caja. Sin el verificador ficticio la referencia queda sin verificar y no se registra venta. `Http::preventStrayRequests()` impide solicitudes bancarias no simuladas. La prueba de caja y la de idempotencia de Fase 3.3 continúan en `QrAttemptsTest.php`. Las pruebas de seis cajeras reales y banco homologado siguen pendientes.

## Flujo y consistencia

| Escenario | Resultado esperado |
| --- | --- |
| Preparar QR con stock controlado | Intento y carrito persistidos; stock sin cambios; cero ventas o ingresos. |
| Pago pendiente, rechazado o desconocido | Ninguna venta ni descuento; mantener estado y permitir recuperación sin nueva emisión insegura. |
| Pago confirmado y stock suficiente | Una venta QR con precios congelados, líneas y descuento transaccional; efectivo esperado sin cambio. |
| Pago confirmado con stock insuficiente | Pago y evidencia conservados en revisión; ninguna venta parcial ni descuento, aviso para administración. |
| Stock ilimitado | No inventar cantidad; tras pago válido registrar unidades vendidas sin reducir existencias. |
| Precio cambia mientras se espera | Importe y líneas finales coinciden con el QR generado; no cobrar otro total. |
| Monto, moneda, estado, referencia o ID incompatibles | No finalizar; registrar motivo y evidencia mínima, sin revelar secretos. Probar explícitamente ausencia de campo de referencia verificable. |
| Mismo abono, doble consulta o webhook repetido | Una sola venta por intento/identidad; si identidad corresponde a otro intento, conflicto y revisión. |
| Modificación del modo, desactivación o cierre mientras espera | Revalidar contexto; si impide venta conservar pago para revisión, sin forzar stock ni alterar cierres históricos. |
| Caja abierta y pago no resuelto | Cierre bloqueado según propuesta; excepción administrativa requiere actor, motivo y registro auditable. |
| Venta QR vs efectivo | QR figura separado; no genera movimiento de efectivo ni se suma al efectivo esperado; abonos sin venta no aparecen como ventas finalizadas. |

## Seis cajeras sin reserva

En seis cajas con una sucursal y **una unidad controlada**, permitir que dos cajeras generen QR para ella: ambas creaciones pueden ser válidas porque no reservan stock. Simular confirmaciones simultáneas y usar barreras que demuestren solapamiento real. Una transacción finaliza y descuenta la unidad; la otra registra pago confirmado en revisión, sin venta y sin stock negativo. Probar el orden inverso, seis solicitudes para cantidades distintas y una venta en efectivo o ajuste durante la espera.

Probar en el motor final la carrera entre dos confirmaciones del mismo intento, confirmación y cierre, confirmación y cambio de modalidad, pagos con la misma identidad bancaria en intentos distintos y dos carritos con SKU en distinto orden. Verificar una sola venta, ausencia de descuentos parciales y persistencia de evidencia de pagos confirmados. Cada prueba usa base/servidor dedicados; no toca bases de otros proyectos.

## Sondeo y fallos

Con un banco falso, comprobar que el POS abierto inicia consultas al backend sin cron, que se respetan intervalos y límites configurables del proveedor, y que dos pestañas o seis cajas no generan consultas simultáneas ilimitadas al mismo intento. Reproducir respuestas pendientes, pagadas, error de conexión, 429/5xx, formato inválido y timeout; retroceder sin emitir un segundo QR. Un webhook no constituye pago; debe provocar consulta independiente.

Simular caídas antes y después de guardar el intento, después de reclamar emisión y antes/después de la respuesta, después de persistir confirmación bancaria y antes/durante/después del commit de venta, y antes de responder al navegador. Al volver a entrar desde otro dispositivo autorizado, recuperar por sesión y mostrar el estado real. Probar usuario inactivo, otra cajera, administrador autorizado y una sucursal no asignada. El worker o cron detenido no impide el sondeo interactivo; al reanudarse puede conciliar intentos antiguos sin duplicar venta. Si la respuesta inicial no da ID ni existe consulta por referencia, mantener revisión y no suponer que no se generó QR.

Antes de implementación/operación: confirmar con el banco límites de sondeo, relación de referencia con ID QR y abono, estados, cancelación, expiración y homologación; acordar procedimientos de devolución/entrega por stock agotado y caja cerrada. Después probar migraciones aditivas, regresión de efectivo, permisos, reportes, auditoría y restauración. No se requiere impresora en esta fase.

## Consolidación y Fase 3.7

PHP: 86 pruebas, 997 aserciones, SQLite en memoria; React: 43 pruebas, incluyendo sondeo visible de 15 segundos, pausa y recuperación incierta; Python: 4 pruebas ficticias. Se verificó el rechazo de la migración piloto frente a MySQL sin conexión. El proveedor HTTP fue simulado; queda pendiente prueba de extremo a extremo navegador/Laravel con banco ficticio y concurrencia InnoDB dedicada. No se ejercitó un banco real ni impresión física en esta fase.

## Avance parcial Fase 3.8

La suite PHP aislada completó 89 pruebas: 88 aprobadas y 1 omitida, 1012 aserciones. Incluye verificación del lock de intento ya ocupado, funciones simuladas de cancelación y consulta por fecha, y una venta QR ficticia que encola una sola copia. No se probó la salida física QR ni una carrera multiproceso. Las 43 pruebas React pasaron con maxWorkers=2; una primera ejecución bajo carga agotó el tiempo de una prueba. Vite compiló. Las suites Python y la integración PHP dependiente de openpyxl quedaron pendientes por falta del paquete.

Faltan pruebas reales de simultaneidad con seis cajas sobre caché y base dedicadas, carrera cancelación/pago, conciliación por fecha, pagos tardíos y navegador-Laravel integrado con proveedor ficticio. No se contactó al banco y las protecciones fuera de testing siguen vigentes.
## Fase 3.9 — prueba basada en contrato oficial

Con el manual 1.4.0, sección 7.4 y anexo 1, se añadió respuesta simulada con payment como arreglo y transactionId bancario distinto de la referencia comercial. Se comprueba una sola venta, un movimiento y un ticket, con stock descontado una vez. Las 32 pruebas focalizadas QR pasaron. La suite PHP completa: 89 aprobadas, 1 omitida, 1027 aserciones. Sin impresión física ni banco real. Pendientes las pruebas de navegador-Laravel, cancelación, conciliación y carreras concurrentes.
Prueba adicional de branchCode: cinco caracteres admitidos y seis rechazados antes de enviar. Repetición completa: 91 pruebas, 90 aprobadas, 1 omitida y 1031 aserciones.

## Comprobación de autenticación preparada

PHPUnit ejecutó 112 pruebas con SQLite en memoria; las pruebas del panel cubren confirmación, éxito y fallo ficticios, token no expuesto, bloqueo de producción por defecto, rechazo del simulador y resultado obsoleto tras cambio de credenciales. No hubo tráfico bancario real. La suite React completa tuvo un fallo de espera en recuperación de efectivo (47/48); su archivo pasó al repetirse aisladamente. Los tres casos focalizados del panel pasaron antes de añadir el caso de ambiente no guardado, que se ejecutará nuevamente.
La repetición posterior de los cuatro casos del panel, incluido el cambio de ambiente sin guardar, aprobó.
