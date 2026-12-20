# Modelo de base de datos existente

Inventario obtenido de las migraciones de `backend/database/migrations/`, del único modelo Eloquent de la aplicación (`app/Models/User.php`) y de una consulta de esquema **de solo lectura** a la SQLite temporal. La SQLite temporal contiene 25 tablas, incluida `migrations`. Esto describe el esquema local ficticio, no certifica la base MariaDB afectada ni datos de producción. Las relaciones están en [RELACIONES_ER.md](RELACIONES_ER.md).

La mayoría de consultas de negocio usan el constructor de consultas de Laravel, no modelos Eloquent propios. `User` es el único modelo propio encontrado; tiene `name`, `email`, `password` como asignables, oculta contraseña y remember token, configura `role=cashier` y `active=true` por defecto y convierte `password` a hash.

## Tablas de negocio existentes

| Tabla | Columnas principales y significado |
| --- | --- |
| `users` | `id`, `name`, `email` único, `password` hash, `role`, `active`, fechas, verificación y remember token. Los roles son un campo, no una tabla de roles. |
| `branches` | `id`, `name`, fechas. La decisión operativa actual es una sucursal; la tabla permanece. |
| `branch_user` | `branch_id` y `user_id`, ambas FK y clave primaria compuesta: asignaciones de acceso. |
| `products` | `id`, `sku` único como texto, `factory_code` opcional, `name`, descripción, categoría, marca, `active`, referencias JSON `image_urls`, `cost_cents` opcional, `retail_cents`, `wholesale_cents`, `sell_unit`, `sell_dozen`, `sell_box` y `units_per_box` opcional. Los montos son centavos enteros; categoría y marca son texto, no tablas separadas. |
| `stocks` | Clave primaria compuesta `branch_id`, `product_id`, ambas FK; `mode` y `units`. No hay fila cuando no está configurado. El almacenamiento de `units` para ilimitado no es existencia física y la API devuelve `null`/`Ilimitado`. |
| `stock_mode_changes` | `id`, FK `branch_id`, `product_id`, `user_id`, `previous_mode`, `new_mode`, `physical_units` opcional y `created_at`; historial previo y actual de cambios de modalidad. |
| `inventory_movements` | `id`, FK sucursal, producto, usuario y venta opcional; `type`, `reason`, modalidades, `delta_units`, `quantity_units`, unidades antes/después y fecha. Los movimientos anteriores a su creación no se reconstruyeron. |
| `registers` | `id`, `branch_id` FK, `name`; unicidad por sucursal y nombre. La cantidad de cajas es configurable. |
| `register_sessions` | `id`, FK `register_id` y `user_id`, apertura y fecha, cierre opcional, `counted_cents`, `expected_cents` y `difference_cents` opcionales. Los nulos históricos siguen siendo desconocidos. |
| `cash_movements` | `id`, FK `register_session_id`, `user_id`, tipo, monto en centavos, motivo y fecha. |
| `sales` | `id`, FK `register_session_id`, `total_cents`, `payment_method`, `received_cents` y `change_cents` opcionales, fechas. Sucursal, caja y cajera se obtienen de la sesión y caja, no están duplicadas directamente en `sales`. |
| `sale_lines` | `id`, FK `sale_id` y `product_id`, SKU y nombre históricos, unidades, precio unitario y subtotal en centavos; no conserva la presentación original. |
| `pos_requests` | `id`, FK `user_id`, `request_key`, `operation`, `payload_hash`, respuesta JSON, estado y fecha; unicidad de usuario y clave para idempotencia. |

## Preparación de importación existente

| Tabla | Columnas y función |
| --- | --- |
| `catalog_imports` | Lote, nombre y hashes de fuente/temporal, `created_by` opcional FK a usuario, estado y fecha; par de hashes único. |
| `catalog_import_rows` | FK a lote, `source_row`, `sku` opcional y JSON `raw`/`issues`; copia de revisión, no catálogo operativo. |
| `catalog_import_stock_proposals` | FK a fila, sucursal y usuario; `quantity_units` opcional, nota y fecha. Son eventos pendientes, no stock aprobado. |
| `catalog_import_reports` | FK a lote, usuario opcional, hashes, colación, estado de verificación, resumen JSON y fecha. La migración está aplicada a SQLite temporal; en el MariaDB afectado estaba pendiente. |

La SQLite de carga temporal `importacion_prueba.sqlite` es una fuente separada, no esta base operativa. Los 814 productos siguen sin importarse al catálogo.

## Infraestructura Laravel existente

`migrations` registra migraciones ejecutadas. `sessions` almacena sesiones web; su `user_id` tiene índice, **no una FK declarada**. `password_reset_tokens` existe por migración, pero no hay flujo de recuperación implementado por API. `cache` y `cache_locks` almacenan caché/bloqueos si se usa ese controlador. `jobs`, `job_batches` y `failed_jobs` son tablas de cola estándar; su existencia no significa que haya workers o integración externa activa.

## Diseño futuro, no implementado

No existen en las migraciones tablas específicas de QR, transacciones bancarias, impresión, dispositivos ni trabajos de impresión. Sus nombres, campos, relaciones, trazabilidad, estados, idempotencia y reglas deberán diseñarse después de revisar los requisitos y el proyecto de referencia. La columna `sales.payment_method` y la respuesta `qr_sales_cents: 0` no constituyen una integración QR. No se crean migraciones en esta fase.
