# Diseño simplificado de cobro QR — propuesta para aprobación

**Implementación limitada a pruebas:** Fase 3.3 agregó intentos; Fase 3.4 adaptó autenticación, generación y consulta con HTTP simulado; Fase 3.5 implementa la finalización transaccional solo en pruebas, usando un verificador ficticio de referencia. El banco y la finalización reales continúan bloqueados porque falta garantía de correlación. El principio aprobado es: **sin confirmación bancaria no hay venta; con confirmación válida se intenta finalizar la venta una sola vez**. Si el banco confirmó pero falta stock o existe otro impedimento, se conserva el pago y se solicita resolución administrativa; no se inventa una venta ni se ignora el abono. QR puro inicialmente, sin pagos mixtos ni impresión real ni reservas.

## Flujo

1. La cajera escanea y cotiza. El servidor calcula por SKU: 1–2 unidades a público y 3 o más a mayorista; la agrupación de presentaciones sigue siendo provisional. Al iniciar QR vuelve a validar productos y stock y guarda el carrito exacto, importes, referencia, sesión y usuario. La comprobación inicial no aparta existencias.
2. Se persiste el intento y su identidad antes de llamar al banco. Tras el commit se reclama la emisión y se genera el QR por el importe exacto. Una emisión con resultado desconocido queda bloqueada para revisión; no se crea otro QR automáticamente. No hay venta ni descuento.
3. El POS consulta al backend mientras la cajera espera; Laravel consulta el banco con límites y obtiene el estado. El navegador no conoce credenciales. Un webhook opcional solo solicita otra consulta; un cron complementa la recuperación y no es necesario para el cobro normal con el POS abierto.
4. Si la respuesta verificada indica pago y corresponde al intento, el servidor persiste esa evidencia y llama al servicio de finalización adaptado. Bajo transacción bloquea sesión, intento y stocks; vuelve a validar disponibilidad, crea venta y líneas, descuenta controlados, registra unidades ilimitadas y vincula la venta. La venta registra método QR, separado del efectivo. La impresión queda para su integración futura.
5. Si no hay confirmación positiva, no se crea venta ni se descuenta ni se registra ingreso. Si el pago sí existe pero la venta falla, el intento muestra **pagado, requiere revisión**, con evidencia y motivo. No permitir volver a cobrar ese importe. Una caída tras la confirmación se recupera consultando el intento persistido.

```mermaid
sequenceDiagram
    actor C as Cajera
    participant UI as POS React
    participant L as Laravel
    participant DB as Base
    participant B as Banco
    C->>UI: Escanear y elegir QR
    UI->>L: Crear intento con carrito e identidad
    L->>DB: Validar y guardar intento, sin descontar
    DB-->>L: Commit
    L->>B: Generar QR, fuera de transacción
    B-->>L: QR o resultado incierto
    L-->>UI: QR y estado persistido
    loop Mientras se espera y dentro de límites
        UI->>L: Consultar estado
        L->>B: Consultar QR
        B-->>L: Estado, importe e identificadores
    end
    alt Sin confirmación positiva
        L-->>UI: Pendiente o incierto; sin venta
    else Pago confirmado y verificable
        L->>DB: Guardar evidencia bancaria
        L->>DB: Transacción: validar stock, venta QR y descuento
        alt Stock suficiente y contexto válido
            DB-->>UI: Venta finalizada una vez
        else Stock insuficiente u otro impedimento
            DB-->>UI: Pago confirmado; revisión administrativa
        end
    end
```

## Cómo sondea Masa Maná realmente

En el POS interno, [dynamic-qr.js:157](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/resources/js/dynamic-qr.js:157) usa `setTimeout`: con modal visible y activo hace `POST` de consulta cada 6,5 segundos hasta 100 consultas; si está oculto, el intento no coincide o se agota ese número, consulta estado local cada 10 segundos. Mientras el documento está oculto no realiza esas consultas. [DynamicQrController::check](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Http/Controllers/DynamicQrController.php:93) llama a `DynamicQrAction::check`; este bloquea por intento, controla tiempo mínimo y consulta `BancoEconomicoGateway::status` ([acción:288](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Actions/DynamicQrAction.php:288), [acción:331](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Actions/DynamicQrAction.php:331), [gateway:81](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Services/BancoEconomicoGateway.php:81)). Su configuración local fija 6 segundos y la ruta también tiene límite; no se conoce el límite contractual del banco para Cabana. Esos intervalos son hechos de MM, **no parámetros aprobados** para Cabana. El scheduler por minuto de MM es complemento ([routes/console.php:7](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/routes/console.php:7)); el webhook es solo señal y no constituye confirmación.

## Reutilización y cambios futuros

| Componente existente | Uso propuesto |
| --- | --- |
| [PosService::quote/sell](../backend/app/Services/PosService.php:28) | Reutilizar cálculo y extraer/adaptar el núcleo transaccional de venta. `sell` actual exige recibido, recalcula precio, escribe `cash` y motivo en efectivo; **no admite QR hoy**. Con QR usar los precios exactos guardados al generar el QR y volver a comprobar stock/contexto, no recalcular un precio diferente después de recibir dinero. |
| [PosIdempotency](../backend/app/Services/PosIdempotency.php:26) | Reutilizar identidad de solicitud; adaptar la frontera porque su callback se ejecuta en una transacción: no llamar al banco dentro de ella. Persistir y emitir tras commit. |
| [PosService::totals](../backend/app/Services/PosService.php:110), sesiones e inventario | Mantener apertura/cierre y stocks por sucursal; agregar subtotal QR real y preservar efectivo físico. Solo se ajusta lo necesario para verificar pendientes y finalizar, sin motor de reservas. |
| [BancoEconomicoGateway](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Services/BancoEconomicoGateway.php:40), [BankQrEmitter](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Services/BankQrEmitter.php:19) y [DynamicQrAction::check](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Actions/DynamicQrAction.php:288) | Reutilizar patrones de autenticación, emisión, consulta y validación tras adaptar sus dependencias de `Order`, empresa y configuración; no copiar sin revisión ni usar credenciales de MM. El frontend Blade/JS se adapta al React existente. |

## Consistencia, concurrencia y recuperación

Antes de la primera llamada externa se guarda el intento; se reclama el envío de manera atómica y la llamada ocurre fuera de la transacción. Ante pérdida de respuesta, se conserva como incierto. La consulta bancaria también ocurre fuera de transacción; si confirma pago, guardar evidencia mínima verificable antes de intentar la venta para no perder un abono si la transacción posterior falla. La escritura de venta, líneas, stocks, movimientos y vínculo al intento ocurre en una transacción corta. Una restricción única de venta por intento y bloqueo de fila impiden dos ventas por el mismo intento; la identidad bancaria se trata según el ámbito de unicidad que confirme el banco. Un pago ambiguo o compartido por varios intentos va a revisión.

Se fija el importe y precio por línea al emitir. Si se modifican precios o presentaciones después, la venta usa la fotografía guardada del QR; si producto, modalidad, sesión o permisos cambian de forma incompatible, se retiene el pago para revisión. Sin stock suficiente no se fuerza la venta, no se descuenta parcialmente ni se crea otra solicitud bancaria. El inventario ilimitado no usa cantidad inventada y sí registra unidades vendidas.

**Riesgo sin reservas:** dos de seis cajeras pueden generar QR para la última unidad. Si ambos clientes pagan, la primera finalización que bloquee y descuente el stock podrá vender; la segunda conserva su pago confirmado en revisión. Puede requerirse conseguir producto, acordar devolución o solución comercial; estas acciones y sus permisos necesitan aprobación. El sistema no puede garantizar disponibilidad durante el tiempo de pago. Precio y evidencia congelados no son una reserva.

Una cajera autorizada recupera por sesión/historial los intentos desde otro navegador; el administrador asignado puede revisar sin suplantarla. Se mantiene como propuesta previa bloquear el cierre mientras hay intentos pendientes o inciertos, con resolución administrativa auditada. Si hay un abono después de un cierre excepcional, se conserva y concilia sin cambiar el cierre histórico. No se asume que vencer localmente signifique que el QR no pueda pagarse.

## Referencia bancaria y SiteGround

MM envía su referencia comercial como `transactionId` al generar, pero el código identifica el `transactionId` de abono como ID bancario, no necesariamente la referencia original ([gateway:47](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Services/BancoEconomicoGateway.php:47), [gateway:91](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Services/BancoEconomicoGateway.php:91)). El POS interno valida estado, importe, moneda y `qrId`; **no se observó comparación directa de referencia comercial al confirmar** ([DynamicQrAction.php:469](C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release/app/Actions/DynamicQrAction.php:469)). Para cumplir la solicitud de validar referencia, el banco debe confirmar qué campo o relación consultable la vincula al QR y su garantía. Hasta entonces no se puede afirmar que esa comprobación esté resuelta; no se finaliza automáticamente si la correlación exigida no puede comprobarse.

El sondeo normal mediante solicitudes HTTP del POS no depende de cron. SiteGround advierte para hosting compartido que se deje al menos 30 minutos entre tareas programadas ([política de uso](https://www.siteground.com/kb/fair-use-siteground-hosting)); confirmar el plan, salida al banco, límites y ejecución de recuperación. Si nadie tiene el POS abierto y el mecanismo complementario falla o se demora, el intento persiste para consulta posterior: no prometer recuperación inmediata. Confirmar con el banco límites globales para seis cajas, expiración y cancelación, estados, consulta tras emisión incierta, unicidad de pago, referencias y devoluciones antes de implementar.

Fase 3.5: `BancoEconomicoAdapter` implementa la interfaz y `QrBankOperations` gestiona las llamadas y evidencia; solo se permite HTTP simulado en testing. `QrSaleFinalizer` reutiliza el registro de venta de `PosService`, valida el carrito histórico y la evidencia, y registra venta y stock en una transacción. El `QrReferenceVerifier` real siempre rechaza la correlación; solo se sustituye por un verificador ficticio dentro de pruebas. La finalización fuera de testing está explícitamente bloqueada. Las incidencias y el reintento administrativo registran eventos, sin devolución bancaria automática. Configuración y condiciones para pruebas futuras: [CONFIGURACION_BANCARIA_QR.md](CONFIGURACION_BANCARIA_QR.md).
