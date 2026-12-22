# Consolidación Release 01 (`integration/cabana-release-01`), Pre-Integración Cabana Print y Plan SiteGround

Proyecto: **Importadora Cabana**
Rama consolidada: `integration/cabana-release-01`
Base de partida: `feature/precios-usd-masivos` (`a8e5a3b`) + `origin/consolidado/propuesta-rodrigo` (`d35d5f8`)

---

## 1. Auditoría técnica de `origin/consolidado/propuesta-rodrigo` (Fase 2)

### 1.1 Ancestro común y commits realmente nuevos
- `integration/qr-pos-rodrigo` (`52dfe16`) ya contenía el trabajo previo de Rodrigo hasta `641fd71`.
- En `origin/consolidado/propuesta-rodrigo`, Rodrigo fusionó `468289a` en `7a95fa2` y añadió **8 commits nuevos** (`126` archivos modificados, `+11,268 / -6,524` líneas):
  1. `e64bd82` — *Agregar recepciones de mercadería y mínimo mayorista por producto*
  2. `2e92874` — *Unificar Productos e Inventario para administración*
  3. `73ab034` — *Agregar bitácora, unificar Cobros QR y ordenar navegación*
  4. `7fbe248` — *Cerrar pendientes de cobros QR, recepción y sucursales del producto*
  5. `5bd0d31` — *Quitar la pantalla y API de migración de catálogo*
  6. `29e4979` — *Cerrar puntos de la auditoría de seguridad*
  7. `e555668` — *Agregar pruebas de seguridad y robustez*
  8. `d35d5f8` — *Mejorar el flujo de venta y las operaciones diarias*

### 1.2 Funcionalidades, contratos API, permisos y migraciones de Rodrigo incorporadas
- **Migraciones aditivas nuevas**:
  - `2026_12_21_000030_add_wholesale_min_units.php`: columna `products.wholesale_min_units` (entero sin signo, por defecto `3`).
  - `2026_12_21_000031_create_purchase_receipts.php`: tablas `purchase_receipts` y `purchase_receipt_lines` para recepción de contenedores/pedidos.
  - `2026_12_21_000040_create_audit_logs.php`: tabla `audit_logs` para bitácora administrativa.
  - `2026_12_21_000050_create_stock_transfers.php`: tablas `stock_transfers` y `stock_transfer_lines` para traslados atómicos entre sucursales.
- **Nuevos endpoints bajo `RequireAdmin` y `throttle:escrituras`**:
  - `POST /api/admin/qr-incidents/{id}/dismiss`: cierre auditado como «no cobrado» cuando el banco no reporta pago.
  - `GET|POST /api/admin/branches/{branch}/receipts` y `GET /api/admin/branches/{branch}/receipts/{receipt}`.
  - `GET /api/admin/branches/{branch}/attention`: alertas operativas del Panel («Por atender»: QR en revisión, agotados con rotación, diferencias de caja y sesiones abiertas de días previos).
  - `GET|POST /api/admin/branches/{branch}/stock-count`: conteo físico guiado con detección de concurrencia `409`.
  - `GET|POST /api/admin/branches/{branch}/transfers` y `GET /api/admin/branches/{branch}/transfers/{transfer}`.
  - `GET /api/admin/product-categories`, `GET /api/admin/products/{product}/stocks`, `GET /api/admin/audit-logs` y `GET /api/admin/products/{product}/audit-logs`.
- **Seguridad y endurecimiento**:
  - Middleware global `SecurityHeaders` (`CSP`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store, private` en `/api/*` y `/media/*`).
  - Límite de intentos fallidos de login por cuenta/hora (`login_account_failed_per_hour`) además de correo+IP, y `RateLimiter` `escrituras` por usuario autenticado.
  - Revocación de sesiones activas en base de datos al desactivar un usuario o cambiar su rol, rechazo de contraseñas débiles o publicadas y comando `php artisan cabana:seguridad`.
- **Interfaz y experiencia de usuario**:
  - Buscador único en **Vender** (`Escanea o busca por nombre`) con resultados flotantes (`ProductSearchResults`) que no desplazan el carrito, más impresión de nota de venta desde navegador (`printSale.ts`).
  - Vista unificada de **Productos** e **Inventario** para administración (columna de stock de la sucursal activa, filtros de stock/categoría/orden y ficha unificada con datos, precios, stock por sucursal, kárdex e historial de bitácora).
  - Unificación de **Cobros QR** (`Por revisar` + pestaña `Configuración del banco` para cuentas con `can_manage_bank_settings`), **Bitácora**, navegación con direcciones `#/...` (soporte de Atrás/Adelante) y exportación `.xlsx` en Reportes.
  - Limpieza del módulo provisional `Migración de catálogo` (`CatalogImport*`), conservando intactas las tablas históricas sin uso.

### 1.3 Conflictos resueltos y decisiones documentadas
1. **Precios USD vs. edición directa en Bs (`ProductController`, `AdminProductsScreen`, `PosController`, `types/api.ts`)**:
   - Se conservó nuestro motor USD con 3 tipos de cambio independientes, margen mínimo mayorista configurable (`Bs 1.00` inicial) y precios pendientes `NULL`, integrando a la vez `wholesale_min_units` editable por producto (por defecto `3`) y la vista unificada con stock/kárdex de Rodrigo.
2. **Actualización de costo en Recepciones (`ReceiptService.php`)**:
   - Se protegió `ReceiptService::receive()` con `!app(UsdPricingService::class)->isUsdLinked($p)` para que una recepción en Bs nunca sobrescriba directamente `cost_cents` en productos vinculados al sistema USD (respetando la regla de que los valores Bs calculados desde USD son de solo lectura), manteniendo la actualización opcional en productos legados no vinculados a USD.
3. **Fotografías mediante URLs HTTPS externas (`SecurityHeaders.php`, `ProductController.php`)**:
   - Rodrigo restringía `img-src` a `'self' data: blob:` y rechazaba/recortaba dominios externos al guardar productos. Para proteger las **927 fotografías con URLs externas** ya cargadas en SiteGround, se habilitó `img-src 'self' data: blob: https:` en CSP y se permitió en `PUT /api/admin/products/{id}` conservar sin recortar las URLs `https://` ya registradas en el producto, manteniendo bloqueada (`422`) la inyección de URLs externas arbitrarias nuevas.
4. **Descuento individual del 10%, pagos mixtos y `QrRuntimeGate` (`PosService.php`, `PosScreen.tsx`, `QrPaymentModal.tsx`, `routes/web.php`)**:
   - Se conservaron íntegramente el descuento fijo del `-10%` (incompatible con el tramo mayorista desde `wholesale_min_units`), pagos en efectivo, QR y mixtos (`Efectivo + QR`), `QrRuntimeGate` (`qr_checkout_enabled` y `qr_reconciliation_enabled`), auto-cierre al confirmar QR y desglose de descuentos/mixtos en reportes y en `printSale.ts`.

---

## 2. Compatibilidad definitiva con SiteGround y MySQL estricto (Fase 5)

1. **Migración `2026_12_21_000010_create_local_print_jobs.php`**:
   - Se eliminó el bloqueo `RuntimeException` exclusivo de SQLite y la ruta local hardcodeada, añadiendo verificación idempotente `Schema::hasTable('local_print_jobs')`. Funciona tanto en instalaciones MySQL/InnoDB nuevas como en SiteGround donde la tabla ya existe.
2. **Consultas de `ReportController` bajo `ONLY_FULL_GROUP_BY`**:
   - `ReportController::sales()` agrupa mediante subconsulta derivada (`fromSub($rowsSub, 'sr')`) con `GROUP BY sr.sale_date, sr.register_id, sr.register_name, sr.cashier_id, sr.cashier_name`, y `ReportController::products()` proyecta `MAX(l.name) AS name` agrupado por `l.sku`, manteniendo el modo estricto de MySQL activo y sin nombres de base hardcodeados.
3. **Normalización controlada de precios provisionales `0 -> NULL` de los 927 productos importados**:
   - Servicio: `App\Services\ImportedCatalogZeroPriceNormalizer`.
   - Comando Artisan: `php artisan cabana:normalizar-precios-importados {json?} {--dry-run} {--expect-count=927}`.
   - Migración controlada: `2026_12_21_000060_normalize_provisional_imported_zero_prices.php` (lee `CABANA_IMPORTED_CATALOG_JSON` y opcionalmente `CABANA_IMPORTED_CATALOG_EXPECTED_COUNT`).
   - **Garantías**:
     - Compara carácter por carácter el SKU exacto del JSON (preservando ceros a la izquierda como `001A` y códigos numéricos largos sin conversión a entero).
     - Solo convierte `0 -> NULL` en productos listados en el JSON que aún tengan precios provisionales `0` y no estén vinculados a USD.
     - Conserva intacto el producto de prueba (`Bs 1`), cualquier producto fuera del JSON y cualquier producto importado al que ya se le haya asignado un precio real (`> 0` o USD).
     - Deja trazabilidad en `product_price_audits` (`source = 'imported_zero_cleanup'`) y `audit_logs` (`product.imported_prices_pending`).
     - Los productos normalizados aparecen en administración como `Sin precios` (`unpriced`) y el backend bloquea (`422`) su cotización y cobro en el POS hasta configurarles precio.

---

## 3. Análisis anticipado para integrar `feature/cabana-print-online` (Fase 6)

Se auditó en solo lectura la rama `feature/cabana-print-online` (`c4a8d4a`, 34 archivos) sin modificar el worktree de Codex. Cuando Codex entregue su cierre final, los puntos exactos de fusión con `integration/cabana-release-01` son:

| Componente | Estado en `release-01` vs `cabana-print-online` | Resolución preparada |
|---|---|---|
| `PosService::recordSale()` | `release-01` guarda instantánea USD, presentación, descuentos y mixtos; `cabana-print-online` agrega `if (config('cabana_print.online_enabled') === true) app(OnlinePrintQueue::class)->enqueueSale((int)$sale);` antes de `LocalPrintPilot::enqueue()`. | Inserción limpia de 1 línea antes de `LocalPrintPilot::enqueue((int)$sale)`. Cubre efectivo, QR y pagos mixtos en la misma transacción sin duplicar tickets. |
| `QrAttemptService` / `QrSaleFinalizer` | Sin cambios conflictivos en `c4a8d4a`: la finalización QR/mixta delega en `PosService::recordSale()`. | Compatible sin cambios adicionales en lógica bancaria. |
| `bootstrap/app.php` y `routes/api.php` | `cabana-print-online` añade `api: __DIR__.'/../routes/api.php'` (`/api/print-agent/*` autenticado por Bearer token `AuthenticatePrintDevice`); `release-01` añade `$middleware->append(SecurityHeaders::class)`. | Conservar ambos: `/api/print-agent/*` no usa sesión/CSRF web y recibe `Cache-Control: no-store, private` de `SecurityHeaders`, totalmente compatible con el agente Windows. |
| `AppServiceProvider.php` | `cabana-print-online` registra `RateLimiter::for('print-agent', ...)`; `release-01` registra `RateLimiter::for('escrituras', ...)` y `login` reforzado. | Conservar los tres `RateLimiter` (`print-agent`, `escrituras` y `login`). |
| `routes/web.php` | `cabana-print-online` agrega 5 rutas `/api/admin/print-jobs*` y `/api/admin/print-devices*` bajo `RequireAdmin` (y aún tenía `CatalogImportController`). | Incorporar únicamente las 5 rutas `/print-*` dentro del grupo `RequireAdmin` de `release-01` (con `throttle:5,1` propio además del techo general `escrituras` de 300/min). |
| Migración `000010_create_local_print_jobs` | Ya alineada en `release-01` sin bloqueo SQLite y con `Schema::hasTable('local_print_jobs')`. | Cero conflicto funcional. |
| Migraciones con prefijo `2026_12_21_000022_*` | `release-01` tiene `2026_12_21_000022_add_usd_pricing_and_exchange_rates.php` y `000026_...`; `cabana-print-online` tiene `2026_12_21_000022_create_online_print_queue.php` y `000023..000025`. | **No renombrar**: Laravel ejecuta las pendientes por nombre completo (`...000022_add_usd...` seguido de `...000022_create_online...`) sobre tablas 100% disjuntas (`exchange_rates`/`products`/`sale_lines` vs `print_devices`/`online_print_jobs`). |
| Frontend (`types/api.ts`, `route.ts`, `App.tsx`, `AppShell.tsx`) | `cabana-print-online` añade la pantalla `'admin-print'` (`AdminPrintScreen.tsx`) y su entrada `Cabana Print` en `ADMIN_ITEMS`. | Añadir `'admin-print'` a `AppScreen`, `PATHS` (`'admin-print': 'impresion'`), `ADMIN_ONLY_SCREENS`, `MORE_HINTS` y `ADMIN_ITEMS` con `PrintIcon`. |

---

## 4. Plan de actualización segura y reversión en SiteGround (Fase 8)

> **Importante**: No ejecutar este despliegue hasta contar con autorización expresa del propietario. No regenerar `APP_KEY` ni modificar `bank_settings`.

### 4.1 Respaldo obligatorio previo al despliegue
1. Activar ventana breve sin cobros en caja y verificar que no existan intentos QR en estado `generating` o `pending`.
2. Respaldar la base MySQL completa de SiteGround:
   ```bash
   mysqldump --single-transaction --routines --triggers -u "$DB_USER" -p "$DB_NAME" > ~/backups/cabana_pre_release01_$(date +%Y%m%d_%H%M%S).sql
   ```
3. Respaldar el archivo `.env` actual (en especial `APP_KEY`, que cifra `bank_settings`) y registrar el commit desplegado actualmente (`git rev-parse HEAD`).
4. Localizar en el servidor la ruta exacta del JSON utilizado en la importación de los 927 productos (ej. `/home/customer/.../catalogo_927.json`).

### 4.2 Pasos de actualización controlada
1. Activar modo mantenimiento:
   ```bash
   php artisan down
   ```
2. Actualizar el código a la versión consolidada aprobada e instalar dependencias de producción:
   ```bash
   git fetch origin
   git checkout integration/cabana-release-01
   composer install --no-dev --optimize-autoloader
   npm ci && npm run build
   ```
3. Ejecutar las migraciones aditivas de esquema (dejando `CABANA_IMPORTED_CATALOG_JSON` vacío en este primer paso para auditar primero en `--dry-run`):
   ```bash
   php artisan migrate --force
   ```
4. Simular la normalización de precios provisionales `0 -> NULL` verificando que coincidan exactamente los **927** productos importados y que el producto de prueba permanezca excluido:
   ```bash
   php artisan cabana:normalizar-precios-importados /ruta/al/catalogo_importado.json --dry-run --expect-count=927
   ```
5. Confirmar que el resumen muestre `SKUs únicos en JSON = 927`, `Productos normalizados (0 -> NULL) = 927` (o `927 - ya configurados`) y aplicar en transacción:
   ```bash
   php artisan cabana:normalizar-precios-importados /ruta/al/catalogo_importado.json --expect-count=927
   ```
6. Limpiar y reconstruir cachés de Laravel y ejecutar revisión de seguridad:
   ```bash
   php artisan optimize:clear
   php artisan config:cache
   php artisan route:cache
   php artisan cabana:seguridad
   php artisan up
   ```

### 4.3 Verificación post-despliegue
- Iniciar sesión como administrador:
  - En **Tipos de cambio**: verificar `Compra = 12.20`, `Público = 13.60`, `Mayorista = 12.40 Bs/USD` y `Margen mínimo mayorista = Bs. 1.00`.
  - En **Edición masiva de precios**: filtrar `Sin precios` y comprobar que los productos importados figuran como `Sin precios` conservando sus fotografías externas y stock `Ilimitado`, y que el producto de prueba de `Bs 1` conserva su precio.
  - En **Reportes -> Ventas** y **Productos vendidos**: verificar carga sin error SQL `ONLY_FULL_GROUP_BY`.
  - En **Cobros QR -> Configuración del banco**: verificar que el estado de validación y credenciales existentes siguen intactos (no realizar cobros reales de prueba sin autorización).
- En **Vender** (cuenta cajera): verificar las 6 cajas en `Sucursal Central` y comprobar que un producto `Sin precios` no puede agregarse/cobrarse hasta asignarle precios USD.

### 4.4 Plan de reversión (Rollback)
Si se detectara cualquier anomalía crítica durante la ventana de mantenimiento:
1. Mantener `php artisan down`.
2. Restaurar el respaldo SQL previo:
   ```bash
   mysql -u "$DB_USER" -p "$DB_NAME" < ~/backups/cabana_pre_release01_YYYYMMDD_HHMMSS.sql
   ```
3. Volver al commit previo registrado, restaurar `.env` si hubiera cambiado, recompilar assets y limpiar cachés:
   ```bash
   git checkout <COMMIT_ANTERIOR>
   composer install --no-dev --optimize-autoloader
   npm ci && npm run build
   php artisan optimize:clear
   php artisan up
   ```
