# Pagos Mixtos (`Efectivo + QR`) y Descuento Individual (`10%`) — Importadora Cabana

Este documento define las reglas comerciales, contables, técnicas y operativas implementadas en `integration/qr-pos-rodrigo` para:
1. **Descuento individual fijo del 10%** por producto en el carrito.
2. **Pagos mixtos (`Efectivo + QR`)** junto a los cobros puros en efectivo y por QR bancario.

---

## 1. Descuento individual fijo del 10%

- **Porcentaje único autorizado:** `10%` fijo (`apply_discount: true`) aplicable y removible por línea de producto directamente desde el carrito en `Vender`.
- **Inmutabilidad del catálogo:** Los precios base del catálogo (`products.retail_cents` y `products.wholesale_cents`) nunca se modifican.
- **No acumulación con tarifa mayorista (`3+ u.`):**
  - El descuento del `10%` solo aplica sobre líneas con tarifa al público (`1` o `2` unidades del mismo producto).
  - Si un producto alcanza `3` o más unidades (tarifa mayorista), el servidor (`PosService::quote`) rechaza con `422` cualquier intento de acumular el `10%` sobre el precio mayorista, y la interfaz desactiva automáticamente el descuento individual para evitar bloqueos en mostrador.
- **Cálculo exacto en centavos enteros (Laravel):**
  - `base_subtotal_cents = units * base_unit_price_cents`
  - `discount_cents = intdiv(base_subtotal_cents * 10 + 50, 100)` (redondeo comercial entero mitad hacia arriba, sin punto flotante).
  - `subtotal_cents = base_subtotal_cents - discount_cents`
- **Auditoría y trazabilidad:**
  - En `sale_lines` se registran `base_unit_price_cents`, `discount_percent` (`0` o `10`), `discount_cents` y `discount_user_id`.
  - En `sales` se registran `subtotal_before_discount_cents`, `discount_cents` y `discount_user_id`.
  - El descuento impacta de forma idéntica el cobro en efectivo, el importe emitido al banco por QR, los pagos mixtos, el ticket térmico (`Star BSC10`) y los reportes financieros.

---

## 2. Arquitectura de Pagos Mixtos (`Efectivo + QR`)

### 2.1. Cálculo del saldo QR y emisión bancaria
1. La cajera selecciona el modo **Efectivo + QR** en el panel de cobro e ingresa la porción exacta de efectivo (`cash_amount_cents`) que entrega el cliente.
2. El servidor valida que `1 <= cash_amount_cents < sale_total_cents`:
   - Si `cash_amount_cents == 0`, es un cobro puro por QR (`payment_mode = 'qr'`).
   - Si `cash_amount_cents >= sale_total_cents`, el servidor rechaza la creación del QR (`422`) indicando utilizar el cobro directo en efectivo.
3. El saldo pendiente por QR se calcula en Laravel como:
   $$\text{qr\_balance\_cents} = \text{sale\_total\_cents} - \text{cash\_amount\_cents}$$
4. En `qr_payment_attempts`:
   - `payment_mode = 'mixed'`
   - `sale_total_cents` guarda el total completo de la venta (con descuento aplicado si corresponde).
   - `cash_amount_cents` guarda la porción en efectivo declarada.
   - `total_cents` guarda **exclusivamente el saldo QR (`qr_balance_cents`)** enviado a `generateQR` y verificado en `statusQR` / `paidQR` del Banco Económico.

### 2.2. Confirmación atómica, inventario y ticket único
- Mientras el QR está en estado `prepared`, `generating`, `pending`, `unknown` o `review`:
  - **No existe ninguna fila en `sales`**.
  - **No se descuenta stock** ni se suma ingreso a la caja.
- Únicamente cuando el Banco Económico confirma el pago exacto de `total_cents` (`qr_balance_cents`) y `QrReferenceVerifier` valida el `qrId`, importe, moneda y `transactionId`, `QrSaleFinalizer` ejecuta una sola transacción:
  1. Registra **una única venta** en `sales` con `payment_method = 'mixed'`, `total_cents = sale_total_cents`, `cash_amount_cents`, `qr_amount_cents`, `received_cents = cash_amount_cents`, `change_cents = 0` y vínculo único `qr_payment_attempt_id`.
  2. Descuenta el inventario **una sola vez** (`Venta mixta (Efectivo + QR)`).
  3. Encola e imprime **un único ticket térmico** (`Metodo: MIXTO (EFECTIVO + QR)`) detallando `TOTAL`, `EFECTIVO` y `QR` (más `SUBTOTAL` y `DESCUENTO 10%` cuando aplica).

### 2.3. Separación en arqueo/cierre de caja y reportes
- **Arqueo y cierre de sesión (`PosService::totals`):**
  - `cash_sales_cents` suma el total de ventas `'cash'` **más** `cash_amount_cents` de las ventas `'mixed'`.
  - `qr_sales_cents` suma el total de ventas `'qr'` **más** `qr_amount_cents` de las ventas `'mixed'`.
  - `expected_cash_cents = opening_cents + cash_sales_cents + cash_in_cents - cash_out_cents`. **Solo la porción física en efectivo incrementa el efectivo esperado en gaveta**; la porción QR ingresa directamente a la cuenta bancaria.
- **Reportes (`ReportController::sales` y `ReportController::cash`):**
  - El reporte de ventas consolida `cash_cents`, `qr_cents` y `discount_cents` separando exactamente ambas porciones de las ventas mixtas.
  - El flujo de caja desglosa las ventas mixtas en un evento `cash_sale` (`Pago mixto (porción efectivo)`) y un evento `qr_sale` (`Pago mixto (porción QR)`).

---

## 3. Tratamiento operativo y técnico del efectivo recibido cuando el QR NO se confirma

En un pago mixto, el cliente entrega billetes/monedas por una parte y escanea el QR por el saldo restante. Para evitar descuadres de gaveta o cobros duplicados, rige el siguiente protocolo obligatorio (reflejado en avisos explícitos dentro del POS y del modal QR):

1. **Custodia separada durante la espera (`prepared` / `generating` / `pending`):**
   - La cajera recibe y cuenta la porción en efectivo (`cash_amount_cents`), pero **la mantiene en custodia separada sobre el mostrador/bandeja** (sin mezclarla con el fondo de la gaveta) hasta que el sistema confirme el pago del QR e imprima el ticket.
   - Contablemente, el sistema **no** suma ese efectivo a `expected_cash_cents` mientras el intento QR no pase a `completed`.

2. **Si el QR se cancela antes o después de emitirse (`status = cancelled`):**
   - El servidor verificó ante el banco que el QR fue anulado sin débito (`statusQRCode = 9`) o cancelado antes de enviarse (`prepared -> cancelled`), liberando `active_session_id`.
   - **Acción con el efectivo:** No se registró ninguna venta ni ingreso en caja. La cajera **devuelve inmediatamente el efectivo en custodia al cliente** (o, si el cliente decide pagar todo en efectivo, vuelve al carrito y cobra el total completo mediante el modo **Efectivo**).

3. **Si el QR vence visualmente sin pago (`isExpired` en `pending`):**
   - La cajera pulsa **«Verificar estado en servidor»** para descartar un pago de último segundo:
     - Si sigue `pending` (no pagado), pulsa **«Cancelar QR en el banco»**. Una vez confirmado `cancelled`, devuelve el efectivo al cliente o cambia a cobro 100% en efectivo.
     - Si el cliente alcanzó a pagar antes del vencimiento bancario, el servidor confirma la venta mixta automáticamente y la cajera ingresa el efectivo en custodia a la gaveta.

4. **Si ocurre corte de red o estado incierto / incidencia (`status = unknown` o `review`):**
   - El intento permanece bloqueado en la sesión (`active_session_id` activo) impidiendo crear otro cobro duplicado ni cerrar la caja sin resolverlo.
   - **Si el banco aún no reporta pago (`unknown` por red):** Reintentar **«Reintentar verificación segura»** sobre el mismo intento. No devolver ni ingresar a gaveta hasta obtener estado definitivo (`completed` o `cancelled`).
   - **Si el banco reportó débito pero falló la finalización (`review`, p. ej. `sale_finalize_failed`):** El cliente **ya pagó el saldo QR** y entregó el efectivo. La cajera **no vuelve a cobrar**, conserva el efectivo separado identificado con el código del intento (`public_id`) y solicita a Administración ejecutar el reintento/conciliación en **Incidencias QR**. Al completarse la venta mixta, el efectivo pasa formalmente a `expected_cash_cents` y se guarda en gaveta.

5. **Si se deshabilitan nuevos cobros QR en Configuración Bancaria (`enabled = false`):**
   - Deshabilitar el interruptor bloquea únicamente la **creación y emisión de nuevos intentos QR** (`POST /api/qr-attempts` y `generate`), pero **mantiene habilitada la consulta, verificación, cancelación, reintento administrativo y conciliación** de cualquier intento QR o mixto emitido previamente, garantizando que ningún pago pendiente quede atrapado sin conciliar.
