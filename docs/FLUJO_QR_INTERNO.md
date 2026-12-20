# Flujo QR interno comprobado en Masa Maná

**Fuente:** código estático de `C:/Dev/masa-mana-redisenio/tmp/integracion-delivery13-preparacion/repo-release` (MM). No describe el checkout público ni una ejecución bancaria real. Véase [estudio](ESTUDIO_QR_MASA_MANA.md) para las rutas y límites.

## Secuencia normal

1. El pedido interno existe y llega a checkout o cobro por tanda. La pantalla ofrece QR o pago mixto; los parciales se incluyen desde `resources/views/orders/checkout.blade.php:48`, `_at_end_payment.blade.php:56` y `_per_batch_payment.blade.php:37`. La parte mixta es comportamiento de MM, no una decisión de Cabana.
2. El navegador consulta el intento existente (`resources/js/dynamic-qr.js:196`–`230`); para crear guarda antes una identidad local y envía clave, versión financiera y contexto (`:177`–`194`). El controlador exige permiso y caja propia abierta (`app/Http/Controllers/DynamicQrController.php:29`–`55`).
3. `DynamicQrAction::generate` bloquea empresa, caja y pedido; verifica versión, saldo, situación y repetición de clave. Si hay QR activo lo reutiliza; si hay incidencia impide un nuevo cobro (`app/Actions/DynamicQrAction.php:114`–`200`). La referencia y el importe BOB se guardan con sesión, persona y vencimiento (`:216`–`224`). En pago mixto el efectivo se registra antes del QR y se mantiene si falla su emisión (`:202`–`226`).
4. Tras confirmar la transacción local, `BankQrEmitter::emit` reclama el intento y llama al gateway fuera de la transacción (`app/Services/BankQrEmitter.php:19`–`48`). `BancoEconomicoGateway::generate` autentica y envía monto exacto, referencia, fecha, moneda y atributos de uso (`app/Services/BancoEconomicoGateway.php:35`–`64`). La imagen e ID se conservan; la interfaz muestra importe, identificador, referencia y vencimiento (`resources/views/orders/_dynamic_qr.blade.php:60`–`71`).
5. Con el modal abierto el navegador consulta periódicamente, y cuando está oculto consulta el estado local (`resources/js/dynamic-qr.js:157`–`175`). El scheduler también encola consultas y reintenta impresión: `routes/console.php:7`; `app/Console/Commands/ReconcileDynamicQrCommand.php:36`–`52`. Opcionalmente el webhook encola una consulta (`app/Http/Controllers/BancoEconomicoWebhookController.php:12`–`23`).
6. El resultado bancario consultado se comprueba bajo transacción: estado pagado, importe, moneda, ID QR y contexto financiero (`DynamicQrAction.php:405`–`420`, `:465`–`488`). La referencia comercial **no se compara ahí**; el `transactionId` bancario no debe asumirse equivalente. Cuando todo corresponde, `RegisterPaymentAction` crea el pago QR y se enlaza al intento (`DynamicQrAction.php:547`–`550`). El pedido cambia de estado conforme al servicio de pagos y saldo; el pago QR no crea movimiento de efectivo (`RegisterPaymentAction.php:138`–`172`).
7. Una vez pagado, se intenta encolar el ticket de pedido o tanda (`DynamicQrAction.php:579`–`602`); un fallo de impresión no revierte el pago y el scheduler puede volver a intentar. No se probó ninguna impresora.

```mermaid
sequenceDiagram
    autonumber
    actor C as Cajera interna
    participant UI as Pantalla pedido (Blade/JS)
    participant POS as DynamicQrController / Action
    participant DB as Base MM
    participant E as BankQrEmitter / Gateway
    participant B as Banco Económico
    participant W as Scheduler / cola
    participant P as Pagos y ticket
    C->>UI: Selecciona QR
    UI->>POS: Consultar intento existente
    UI->>UI: Guardar identidad local antes del envío
    UI->>POS: Crear con clave y versión
    POS->>DB: Bloquear pedido y caja; guardar intento
    DB-->>POS: Commit
    POS->>E: Reclamar y emitir
    E->>B: Autenticar y solicitar QR por importe y referencia
    B-->>E: ID e imagen o respuesta incierta
    E->>DB: Guardar resultado y estado
    POS-->>UI: Estado, importe, URL de imagen
    UI-->>C: Mostrar QR
    loop Mientras corresponde
        UI->>POS: Consultar
        W->>POS: Conciliar en segundo plano
        POS->>B: Consultar estado por ID
        B-->>POS: Estado y datos de pago
    end
    opt Webhook habilitado
        B-->>POS: Señal de posible pago
        POS->>W: Encolar nueva consulta
    end
    POS->>DB: Validar contexto y registrar pago una vez
    POS->>P: Solicitar ticket tras confirmación
    P-->>C: Estado actualizado; impresión sujeta a infraestructura
```

## Estados, recuperación y límites

Los estados son `creating`, `pending`, `failed`, `generation_unknown`, `cancelled`, `paid`, `reconciliation_required` (`app/Enums/DynamicQrStatus.php:5`). Las fases de emisión distinguen `prepared`, `send_armed`, `generated`, `generation_unknown` y `error_confirmed` (`app/Enums/DynamicQrGenerationPhase.php:5`); un intento reclamado no se reemite a ciegas. Un intento atascado en creación pasa a resultado desconocido tras tres minutos (`ReconcileDynamicQrCommand.php:20`).

La clave local y la consulta al servidor permiten recuperar el intento al regresar al pedido (`dynamic-qr.js:10`, `:177`, `:210`); el scheduler puede proseguir sin el navegador si está instalado y activo. No se puede asegurar recuperación automática de un envío incierto sin identificador o con infraestructura detenida. El bloqueo y la respuesta al cliente piden revisión, no otra generación.

La cancelación primero consulta y después vuelve a consultar para verificar (`DynamicQrAction.php:344`–`354`). Los cancelados se vigilan durante una ventana limitada para detectar pagos tardíos (`ReconcileDynamicQrCommand.php:45`–`50`); un pago posterior a vencimiento o cancelación queda para conciliación, no se cobra automáticamente (`DynamicQrAction.php:481`–`488`). La caducidad local sin confirmación bancaria también exige revisión (`:563`–`566`).

El trabajo de cola declara tres intentos, tiempos de espera y backoff (`app/Jobs/ReconcileDynamicQr.php:15`–`30`). El cliente limita la repetición y el servidor aplica bloqueos de caché; estos mecanismos dependen de almacén y workers compartidos. No se verificó su funcionamiento desplegado.
