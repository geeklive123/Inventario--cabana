# Consolidación Final Release 01 (`integration/cabana-release-01`) — Cabana Print (`72843b6`), Precios USD, Rodrigo y Plan SiteGround

Proyecto: **Importadora Cabana**  
Rama consolidada: `integration/cabana-release-01`  
Ramas integradas:
- `feature/precios-usd-masivos` (`a8e5a3b`)
- `origin/consolidado/propuesta-rodrigo` (`d35d5f8`)
- `origin/feature/cabana-print-online` (`72843b6` — commit actualmente desplegado en SiteGround)

---

## 1. Integración final de Cabana Print (`72843b6`)

Se integró `feature/cabana-print-online` hasta el commit **`72843b6`** conservando intactos el protocolo HTTP, las tablas y las migraciones ya aplicadas en SiteGround:

1. **Sondeo de 2 segundos y límites para 6 cajas en la misma IP**:
   - `cabana-print/CabanaPrint.cs`: `PollPolicy.NormalMilliseconds = 2000` (con retroceso exponencial hasta `30000` ms ante fallos y recuperación inmediata a `2000` ms).
   - `AppServiceProvider.php` y `routes/api.php`: `RateLimiter::for('print-agent')` con `90` solicitudes/minuto por credencial (`sha256` del Bearer token) y cota de `600` solicitudes/minuto por IP, permitiendo a las 6 cajas operar simultáneamente desde la IP de la tienda sin colisionar en `429`.
2. **Conservación de dispositivos, credenciales, vinculaciones y prevención de duplicados**:
   - Se conservan sin renombrar las migraciones ya aplicadas en SiteGround:
     - `2026_12_21_000010_create_local_print_jobs.php`
     - `2026_12_21_000022_create_online_print_queue.php`
     - `2026_12_21_000023_print_device_security.php`
     - `2026_12_21_000024_print_job_events.php`
     - `2026_12_21_000025_print_reprints.php`
   - `PosService::recordSale()` encola **una sola impresión original** (`kind = 'sale_original'`, índice único `(sale_id, kind)`) dentro de la misma transacción de venta para pagos en **efectivo**, **QR** y **mixtos (`Efectivo + QR`)**.
   - Aislamiento estricto por `register_id`: cada agente Windows (`CabanaPrint.exe`) vinculado a su caja solo puede listar, reclamar, descargar documento y transicionar trabajos de su propia caja.
   - Compatibilidad 100% con los dispositivos Windows ya instalados: `PrintAgentController::document()` entrega `sale` (`payment_method`, `discount_cents`, `cash_amount_cents`, `qr_amount_cents`, `received_cents`, `change_cents`, `register_name`, `cashier`) y `lines` (`base_unit_price_cents`, `discount_cents`, `unit_price_cents`, `subtotal_cents`) sin exponer costos ni campos internos USD.

---

## 2. Permisos por rol: Cajeras, Almacén y Administración

> **Actualización:** el rol `inventory` («Encargada de inventario») se unificó con `warehouse` («Almacén») y quedan tres roles base. Almacén maneja productos y stock de sus sucursales; cambiar costos y precios, la edición masiva, los reportes, los tipos de cambio y la bitácora se le activan en **Usuarios y roles → Roles**. La migración `2026_12_22_000040` pasa las cuentas `inventory` existentes a un rol creado con el mismo nombre y los mismos permisos. Los puntos 1 y 2 describen los roles tal como eran antes de esa unificación.

1. **Rol `inventory` («Encargada de inventario»)** — habilitado sin alterar esquema de `users` (`role` es `VARCHAR`):
   - **Permitido (`RequireCatalogAccess`)**:
     - Consulta de tipos de cambio vigentes (`GET /api/admin/exchange-rates`, solo lectura para cálculo USD → Bs).
     - **Productos + Stock** (`/#/productos`): alta/edición de productos, carga individual de **Costo de compra USD**, **Precio público USD** y **Precio mayorista USD**, fotografías y stock por sucursal asignada.
     - **Edición masiva de precios** (`/#/precios-masivos`): planilla tipo Excel en USD, pegado masivo, exportación e importación `.xlsx` por SKU exacto e historial de precios.
     - **Mercadería** en sucursales asignadas: **Recepciones**, **Conteo físico** y **Traslados**.
   - **Bloqueado en backend (`403`) y oculto en interfaz**:
     - Configuración bancaria (`/api/admin/bank-settings*`).
     - Administración de usuarios (`/api/admin/users*`).
     - Modificación global de tipos de cambio (`POST /api/admin/exchange-rates/preview`, `PUT /api/admin/exchange-rates`).
     - Dispositivos y reimpresiones de **Cabana Print** (`/api/admin/print-devices*`, `/api/admin/print-jobs*`).
     - Incidencias y conciliaciones de **Cobros QR** (`/api/admin/branches/*/qr-incidents`, `/api/admin/qr-incidents/*`, `/api/admin/branches/*/qr-reconciliations`).
     - Reportes financieros de ventas/caja, bitácora general de accesos/usuarios y apertura u operación de sesiones de caja POS.
2. **Rol `warehouse` («Almacén»)** — crea y edita productos y carga su stock inicial, sin cambios de esquema:
   - **Permitido**: listar, crear y editar productos (datos, fotografías, formas de venta y estado activo), incluido **Agregar varios**; ver costo y precios sin modificarlos; cargar el **stock inicial** como cantidad, una sola vez por producto y sucursal asignada; ver el stock de un producto en sus sucursales y su historial de cambios (sin direcciones IP); lectura de categorías y tipos de cambio; su propia sesión y contraseña.
   - **Bloqueado (`403`)**: todo lo demás, incluidos definir costo y precios (`422`), corregir stock ya cargado, stock ilimitado, recepciones, conteo, traslados, edición masiva de precios, ventas, caja, reportes, usuarios y banco. `RestrictWarehouseAccess` es una lista de rutas permitidas: una ruta nueva queda cerrada para este rol hasta agregarla allí.
   - Necesita al menos una sucursal asignada para cargar stock; sin ella solo trabaja con el catálogo.
3. **Aislamiento de cajeras y supervisión administrativa**:
   - Cada cajera (`role = 'cashier'`) solo puede consultar sus propias sesiones de caja y sus propios intentos/pagos QR (`403` ante cualquier sesión o QR de otra cajera).
   - El administrador (`role = 'admin'`) supervisa las 6 cajas desde **Panel**, **Reportes** y **Cobros QR → Cobros autorizados por turno** (con nombre del cliente pagador, banco origen, monto, número de transacción y cajero del turno); la pestaña **Configuración del banco** permanece restringida exclusivamente a cuentas con `can_manage_bank_settings = true`.

---

## 3. Normalización segura y no destructiva del catálogo importado (`catalogo_cabana.json`)

- **Archivo real en SiteGround**: `backend/storage/imports/catalogo_cabana.json` (resuelto automáticamente tanto desde `backend/` como `storage/imports/catalogo_cabana.json` o `backend/storage/imports/catalogo_cabana.json`).
- **Protección contra doble ejecución (`ImportedCatalogZeroPriceNormalizer`)**:
  - Al aplicarse por primera vez (ya sea mediante `php artisan cabana:normalizar-precios-importados` o mediante `2026_12_21_000060_normalize_provisional_imported_zero_prices.php` si se definió `CABANA_IMPORTED_CATALOG_JSON`), registra bajo bloqueo transaccional la marca `imported_catalog_zero_prices_normalized` en `pricing_settings`.
  - Si la migración o el comando manual se ejecutan una segunda vez, el candado detiene inmediatamente cualquier escritura (`OMITIDO POR CANDADO DE EJECUCIÓN ÚNICA`), garantizando que jamás se ejecute dos veces ni afecte precios cargados posteriormente por las encargadas de inventario.
  - Además, a nivel de fila solo convierte `0 -> NULL` en SKUs exactos del JSON que no tengan precios USD ni importes `> 0`, preservando los **928 productos** (927 importados + 1 de prueba `Bs 1`), usuarios, ventas, sesiones, los 3 dispositivos de impresión registrados y `bank_settings`.

---

## 4. Procedimiento exacto de actualización y reversión en SiteGround

> **Punto de reversión verificado en producción**: commit **`72843b6`** (incluyendo parches locales previos y `backend/public/build` actuales).  
> **Restricción absoluta**: NO regenerar `APP_KEY`, NO modificar `bank_settings`, NO eliminar `print_devices` ni `backend/storage/imports/catalogo_cabana.json`.

### 4.1 Paso 1 — Respaldo completo antes de actualizar
Ejecutar por SSH en SiteGround dentro de la raíz del repositorio (ajustar ruta base si aplica):

```bash
BACKUP_TS=$(date +%Y%m%d_%H%M%S)
BACKUP_DIR="$HOME/backups/cabana_72843b6_${BACKUP_TS}"
mkdir -p "$BACKUP_DIR"

# 1. Confirmar commit actual (debe ser 72843b6) y respaldar parches locales del árbol Git
git rev-parse HEAD > "$BACKUP_DIR/head_commit.txt"
git status --short > "$BACKUP_DIR/git_status.txt"
git diff > "$BACKUP_DIR/local_patches_72843b6.patch"

# 2. Respaldar .env (con APP_KEY y CABANA_PRINT_ONLINE_ENABLED), assets compilados actuales y JSON de importación
cp backend/.env "$BACKUP_DIR/.env.backup"
tar -czf "$BACKUP_DIR/public_build_72843b6.tar.gz" -C backend public/build
cp backend/storage/imports/catalogo_cabana.json "$BACKUP_DIR/catalogo_cabana.json.backup"

# 3. Poner Laravel en mantenimiento breve (tras verificar que no haya cobros QR generándose en ese instante)
cd backend
php artisan down

# 4. Respaldo íntegro y consistente de MySQL/InnoDB (incluye los 928 productos, ventas, sesiones, print_devices y bank_settings)
DB_HOST=$(grep -E '^DB_HOST=' .env | cut -d '=' -f2- | tr -d '"\r')
DB_PORT=$(grep -E '^DB_PORT=' .env | cut -d '=' -f2- | tr -d '"\r')
DB_NAME=$(grep -E '^DB_DATABASE=' .env | cut -d '=' -f2- | tr -d '"\r')
DB_USER=$(grep -E '^DB_USERNAME=' .env | cut -d '=' -f2- | tr -d '"\r')
mysqldump --single-transaction --routines --triggers -h "${DB_HOST:-127.0.0.1}" -P "${DB_PORT:-3306}" -u "$DB_USER" -p "$DB_NAME" > "$BACKUP_DIR/mysql_72843b6.sql"
cd ..
```

### 4.2 Paso 2 — Actualización de código, compilación y migraciones aditivas
*(Nota: Si en SiteGround no se compila Node con `npm`, los assets compilados pueden subirse desde el artefacto `backend/public/build` generado localmente desde el mismo commit).*

```bash
# 1. Limpiar únicamente los parches manuales rastreados ya incorporados definitivamente en release-01 (ya respaldados en local_patches_72843b6.patch)
git checkout -- backend/database/migrations/2026_12_21_000010_create_local_print_jobs.php backend/app/Http/Controllers/ReportController.php 2>/dev/null || true

# 2. Traer y posicionar la rama consolidada
git fetch origin
git checkout integration/cabana-release-01
git pull --ff-only origin integration/cabana-release-01

# 3. Instalar dependencias PHP de producción y compilar frontend
cd backend
composer install --no-dev --optimize-autoloader
npm ci && npm run build

# 4. Ejecutar migraciones aditivas pendientes (conserva intactas las migraciones 000022..000025 de Cabana Print ya aplicadas)
php artisan migrate --force
```

### 4.3 Paso 3 — Simulación y normalización controlada de los 927 precios provisionales

```bash
# 1. Simular en seco (--dry-run) contra backend/storage/imports/catalogo_cabana.json
php artisan cabana:normalizar-precios-importados storage/imports/catalogo_cabana.json --dry-run --expect-count=927

# 2. Verificado en la tabla que SKUs únicos = 927 y que el producto de prueba Bs 1 queda intacto, aplicar una única vez:
php artisan cabana:normalizar-precios-importados storage/imports/catalogo_cabana.json --expect-count=927

# 3. Reconstruir cachés, verificar seguridad y abrir sistema
php artisan optimize:clear
php artisan config:cache
php artisan route:cache
php artisan cabana:seguridad
php artisan up
```

### 4.4 Paso 4 — Creación de cuentas de almacén
1. Ingresar con cuenta `Administrador` → **Usuarios y roles** → **Nuevo usuario**.
2. Seleccionar **Rol: Almacén**, marcar **Sucursal Central** y asignar contraseña segura (mínimo 12 caracteres).
3. Si también asigna precios, crear antes un rol propio a partir de Almacén y activarle **Cambiar costos y precios** y **Edición masiva de precios**.
4. Verificar que al iniciar sesión ve **Productos** con el stock de su sucursal, sin acceso a banco, usuarios ni Cabana Print.

### 4.5 Procedimiento exacto de reversión (Rollback a `72843b6`)
En caso de requerir reversión inmediata durante la ventana de mantenimiento:

```bash
cd ~/ruta/del/repositorio/backend
php artisan down

# 1. Restaurar la base de datos MySQL exacta previa a la actualización
mysql -h "${DB_HOST:-127.0.0.1}" -P "${DB_PORT:-3306}" -u "$DB_USER" -p "$DB_NAME" < "$BACKUP_DIR/mysql_72843b6.sql"

# 2. Restaurar .env respaldado (por seguridad, aunque no se modifica)
cp "$BACKUP_DIR/.env.backup" .env

# 3. Volver al commit 72843b6, reaplicar los parches locales originales y restaurar public/build previo
cd ..
git checkout 72843b6
if [ -s "$BACKUP_DIR/local_patches_72843b6.patch" ]; then
  git apply "$BACKUP_DIR/local_patches_72843b6.patch"
fi
rm -rf backend/public/build
tar -xzf "$BACKUP_DIR/public_build_72843b6.tar.gz" -C backend

# 4. Restaurar autoloader/cachés de 72843b6 y levantar servicio
cd backend
composer install --no-dev --optimize-autoloader
php artisan optimize:clear
php artisan up
```
