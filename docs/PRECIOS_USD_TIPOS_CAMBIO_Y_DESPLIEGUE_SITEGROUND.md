# Automatización de Precios en USD, Tipos de Cambio Comerciales y Edición Masiva — Importadora Cabana

## 1. Resumen arquitectónico

Rama: `feature/precios-usd-masivos` (creada desde `integration/qr-pos-rodrigo` en el commit `52dfe16`).

El módulo incorpora precios base en dólares estadounidenses (`USD`) con tres tipos de cambio comerciales internos e independientes almacenados en base de datos, manteniendo todas las operaciones de caja, tickets, pagos en efectivo, cobros QR Banco Económico, pagos mixtos, descuentos del 10%, reportes y cierres exclusivamente en bolivianos (`Bs`).

### Nomenclatura comercial aplicada

Se respeta estrictamente el diccionario maestro (`Diccionario_Maestro_MUNDO_JUGUETE_2026-12-19.xlsx`):

| Concepto comercial | Campo base USD | Campo calculado Bs | Columna en `products` |
|---|---|---|---|
| **Costo de compra** | `COSTO_COMPRA_USD` | `COSTO_COMPRA_BS` | `cost_usd_cents` → `cost_cents` |
| **Precio público** | `PRECIO_PUBLICO_USD` | `PRECIO_PUBLICO_BS` | `retail_usd_cents` → `retail_cents` |
| **Precio mayorista** | `PRECIO_MAYORISTA_USD` | `PRECIO_MAYORISTA_BS` | `wholesale_usd_cents` → `wholesale_cents` |

- No se utiliza en ningún módulo la denominación *precio minorista*.
- No se implementaron reglas sobre `PRECIO_VIP_BS` ni `PRECIO_OFERTA_BS`, ni se importaron todavía los precios históricos del diccionario maestro.

---

## 2. Motor de cálculo monetario exacto (`App\Services\UsdPricingService`)

Toda la aritmética utiliza enteros escalados de 64 bits (escala `10^-2` para centavos USD y `10^-4` para tipos de cambio Bs/USD, produciendo micro-bolivianos `10^-6` sin operaciones `float`):

1. **Costo de compra Bs (conserva 2 decimales, redondeo comercial half-up al centavo):**
   $$\text{COSTO\_COMPRA\_BS} = \text{COSTO\_COMPRA\_USD} \times \text{TIPO\_CAMBIO\_COMPRA}$$
   `intdiv(cost_usd_cents * purchase_rate_scaled + 5000, 10000)` centavos de Bs.

2. **Precio público Bs y Precio mayorista Bs (redondeo siempre hacia arriba al boliviano entero, más margen mínimo mayorista configurable):**
   $$\text{PRECIO\_PUBLICO\_BS} = \lceil \text{PRECIO\_PUBLICO\_USD} \times \text{TIPO\_CAMBIO\_PUBLICO} \rceil$$
   $$\text{PRECIO\_MAYORISTA\_BS} = \max\left(\lceil \text{PRECIO\_MAYORISTA\_USD} \times \text{TIPO\_CAMBIO\_MAYORISTA} \rceil,\ \lceil \text{COSTO\_COMPRA\_BS} + \text{MARGEN\_MINIMO\_MAYORISTA\_BS} \rceil\right)$$
   - `intdiv(usd_cents * rate_scaled + 999999, 1000000) * 100` centavos de Bs (y `intdiv(cost_cents + min_margin_cents + 99, 100) * 100` para el piso de margen cuando existe `Costo de compra Bs`).
   - El margen mínimo mayorista se almacena en base de datos (`pricing_settings.min_wholesale_margin_cents`, valor inicial `Bs 1.00` = `100` centavos) y es configurable por administración en **Tipos de cambio** con vista previa del impacto y auditoría.
   - Si el resultado exacto ya es un entero exacto en bolivianos (por ejemplo `5.00 × 13.60 = 68.00` o `10.00 × 13.60 = 136.00`), conserva `Bs 68` y `Bs 136` sin incrementar `+1 Bs`.

---

## 3. Esquema aditivo (`2026_12_21_000022_add_usd_pricing_and_exchange_rates.php` y `2026_12_21_000026_add_min_wholesale_margin_setting.php`)

1. **`exchange_rates` y `pricing_settings`**:
   - Tres registros independientes en `exchange_rates` (`purchase`, `retail`, `wholesale`) con `rate_scaled` (`UNSIGNED BIGINT`), `updated_by_user_id` y marcas de tiempo.
   - Valores iniciales sembrados en base de datos desde configuración (`Compra = 12.20`, `Público = 13.60`, `Mayorista = 12.40` Bs/USD).
   - Tabla `pricing_settings` con `min_wholesale_margin_cents` (valor inicial `100` = `Bs 1.00`) editable desde la interfaz administrativa **Tipos de cambio** sin depender de servicios externos ni tareas `cron`.
2. **`exchange_rate_logs`**:
   - Historial de modificaciones de tipos de cambio (`batch_id`, `rate_type`, `previous_rate_scaled`, `new_rate_scaled`, `affected_products_count`, `user_id`, `note`, `created_at`).
3. **`product_price_audits`**:
   - Auditoría detallada por producto (`product_id`, `user_id`, `source` [`individual`, `bulk_grid`, `excel_import`, `exchange_rate`], `batch_id`, `old_values`, `new_values`, `exchange_rates_snapshot`, `created_at`).
4. **`products` (aditivo y retrocompatible)**:
   - `retail_cents` y `wholesale_cents` pasan a ser `NULLABLE` para permitir registrar productos con precios pendientes (`Sin precios`) sin asignar `0`.
   - Columnas nuevas: `cost_usd_cents`, `retail_usd_cents`, `wholesale_usd_cents`, `pricing_version` (bloqueo optimista contra ediciones concurrentes), `prices_updated_at`, `prices_updated_by_user_id`.
   - Los productos existentes con precios en Bs permanecen operativos sin reinterpretarse como USD hasta que administración los vincule explícitamente.
5. **`sale_lines` (aditivo para ventas nuevas)**:
   - `price_tier` (`retail` | `wholesale`), `base_usd_cents` y `exchange_rate_scaled` para trazabilidad histórica inmutable sin alterar ventas anteriores ni intentos QR existentes.

---

## 4. Endpoints administrativos y seguridad RBAC

Todas las rutas administrativas están protegidas por sesión autenticada, usuario activo y middleware `RequireAdmin`:

- `GET /api/admin/exchange-rates` — Tipos de cambio vigentes, resumen de vinculación del catálogo e historial paginado.
- `POST /api/admin/exchange-rates/preview` — Vista previa del impacto (tipo anterior/nuevo, cantidad de productos afectados y ejemplos antes/después).
- `PUT /api/admin/exchange-rates` — Aplicación transaccional y atómica con protección de concurrencia (`409` si cambiaron los tipos base).
- `GET /api/admin/product-prices` — Listado para **Edición masiva de precios** (filtros por SKU, código de fábrica, nombre, categoría y estado `unpriced` / `incomplete` / `configured`, paginación `20`, `50`, `100`).
- `PUT /api/admin/product-prices/bulk` — Guardado masivo transaccional con verificación de `expected_pricing_version` por fila (`409 CONCURRENT_MODIFICATION` ante colisión).
- `GET /api/admin/product-prices/export` — Exportación nativa `.xlsx` (`App\Support\XlsxSpreadsheet`, sin dependencias externas) con las 7 columnas oficiales y formato texto `@` en `SKU`.
- `POST /api/admin/product-prices/import/preview` — Vista previa de importación `.xlsx` (detecta SKUs duplicados, SKUs inexistentes, valores negativos/cero/inválidos, conserva precios cuando la celda está vacía y admite `BORRAR` o casilla explícita para limpiar).
- `POST /api/admin/product-prices/import/confirm` — Confirmación transaccional de importación de precios (nunca crea productos ni altera nombres, categorías, códigos de fábrica, imágenes ni existencias).
- `GET /api/admin/product-price-audits` — Consulta paginada de auditoría de precios.

### Protección frente a cajeros

Las respuestas para cuentas con rol `cashier` (`/api/products`, `/api/catalog/products`, `/api/quotes`, `/api/sales/{id}`, `/api/register-sessions/{id}/sales`, `/api/qr-attempts/{id}` y errores `409 PRICE_CHANGED`) **nunca** incluyen `cost_cents`, `*_usd_cents` ni `exchange_rate_scaled`.

---

## 5. Instrucciones para integración posterior en `integration/qr-pos-rodrigo`

1. Verificar árbol limpio en `C:\Dev\Mundo-Juguete-integracion`:
   ```powershell
   git status -sb
   ```
2. Cambiar a `integration/qr-pos-rodrigo` y fusionar sin sobrescribir historial (`--no-ff` o `--ff-only` según política de consolidación):
   ```powershell
   git checkout integration/qr-pos-rodrigo
   git merge --no-ff feature/precios-usd-masivos
   ```
3. Ejecutar la migración aditiva y verificar las suites:
   ```powershell
   php artisan migrate --force
   php vendor/bin/phpunit
   npm test -- --run --maxWorkers=4
   npm run build
   ```

---

## 6. Instrucciones para despliegue seguro en SiteGround (preservando parches sobre `52dfe16`)

SiteGround fue desplegado desde el commit `52dfe16` y cuenta con **dos correcciones locales de compatibilidad aplicadas directamente en el servidor**. Para actualizar sin perder dichas correcciones ni alterar `APP_KEY` o credenciales bancarias:

1. **Respaldar la base de datos MySQL y auditar los dos parches locales del servidor antes de actualizar Git:**
   ```bash
   cd ~/www/<directorio-app>/backend
   git status -sb
   git diff > ~/respaldo_parches_siteground_52dfe16.patch
   cp .env ~/respaldo_env_pre_precios_usd.bak
   mysqldump -u <usuario_bd> -p <nombre_bd> > ~/respaldo_bd_pre_precios_usd_$(date +%Y%m%d_%H%M%S).sql
   ```
   *(Verificar que `~/respaldo_parches_siteground_52dfe16.patch` contenga exactamente las dos correcciones de compatibilidad del servidor).*

2. **Resguardar temporalmente las dos correcciones del servidor con `git stash`:**
   ```bash
   git stash push -m "parches-compatibilidad-siteground-52dfe16"
   ```

3. **Traer la versión integrada y compilada (o compilar assets `public/build`) sin usar `git reset --hard` ni `force`:**
   ```bash
   git fetch origin
   git checkout feature/precios-usd-masivos
   git pull --ff-only origin feature/precios-usd-masivos
   ```

4. **Reaplicar las dos correcciones de compatibilidad de SiteGround y verificar que no haya conflictos:**
   ```bash
   git stash pop
   git status -sb
   ```
   *(Si existiera algún conflicto puntual, resolverlo conservando las dos adaptaciones del servidor utilizando `~/respaldo_parches_siteground_52dfe16.patch` como referencia exacta).*

5. **Verificar extensiones PHP requeridas (estándar en SiteGround PHP 8.2+):**
   ```bash
   php -m | grep -E "zip|dom|bcmath|pdo_mysql"
   ```

6. **Aplicar únicamente la migración aditiva (sin `migrate:fresh`, sin `db:seed`, sin `key:generate`):**
   ```bash
   php artisan migrate --force
   ```

7. **Publicar assets compilados de Vite y limpiar cachés de Laravel:**
   - Subir `backend/public/build/` compilado con `npm run build` (si Node no se ejecuta en el servidor compartido).
   ```bash
   php artisan config:clear
   php artisan route:clear
   php artisan view:clear
   ```

8. **Verificación post-despliegue en SiteGround:**
   - Comprobar que `APP_KEY` en `.env` no cambió y que la configuración cifrada de Banco Económico continúa legible.
   - Iniciar sesión como administrador, abrir **Tipos de cambio** y verificar los tres valores iniciales (`12.20`, `13.60`, `12.40` Bs/USD).
   - Verificar que los productos existentes conservan sus precios en Bs y que las ventas históricas e intentos QR previos permanecen intactos.
