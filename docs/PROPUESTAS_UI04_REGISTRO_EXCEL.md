# Fase UI-04 — Revisión de Modelo de Datos y Tres Propuestas Visuales (Registro Rápido Tipo Excel)

> **Estado:** Únicamente diseño y prototipos visuales aislados en `C:\Dev\Mundo-Juguete-ui` (`feature/ui-cabana`, puerto `8086`). No se modificó lógica funcional, base de datos ni los módulos POS y QR. Pendiente de selección y aprobación antes de implementar.

- **Prototipo interactivo vivo en puerto 8086:** `http://127.0.0.1:8086/prototipos/ui04-registro-excel.html`
  - `?propuesta=a&filas=10` — Propuesta A (Planilla Integral Compacta)
  - `?propuesta=b&filas=20` — Propuesta B (Grilla + Inspector Lateral de Validación)
  - `?propuesta=c&filas=50` — Propuesta C (Visor Oscuro Cabana + Reglas Masivas y Bloques Agrupados)

---

## 1. Revisión del Modelo de Datos Existente (Antes de Proponer Campos)

Se inspeccionaron las migraciones `2026_12_19_000000_create_pos_tables.php`, `2026_12_19_000001_inventory_modes.php`, `2026_12_19_000003_extend_products.php`, `2026_12_19_000004_create_inventory_movements.php`, `ProductController.php`, `InventoryController.php` y `CONTRATO_API.md`.

### 1.1 Mapeo exacto contra tablas y contratos actuales

| Campo requerido en UI-04 | Tabla / Endpoint actual | Columna y tipo real | Regla de negocio / validación actual | ¿Requiere campo nuevo en BD? |
| :--- | :--- | :--- | :--- | :---: |
| **SKU** | `products` (`POST /api/admin/products`) | `sku` (`string`, máx. 255, `unique`) | Obligatorio. Texto exacto (conservar ceros a la izquierda y espacios). En MySQL/MariaDB usa colación `utf8mb4_unicode_ci` (*case-insensitive*). | **No** |
| **Código de fábrica** | `products` | `factory_code` (`string`, nullable, máx. 255) | Opcional. Varios productos pueden compartir referencia de fábrica (advertencia, no bloquea unicidad). | **No** |
| **Nombre** | `products` | `name` (`string`, máx. 255) | Obligatorio (no vacío tras `trim`). | **No** |
| **Categoría** | `products` | `category` (`string`, nullable, máx. 255) | Opcional. Cadena única libre (no existe tabla relacional ni arreglo múltiple de categorías). | **No** |
| **Costo** | `products` | `cost_cents` (`unsignedBigInteger`, nullable) | Opcional (`null` si se desconoce). Entero exacto en centavos (`0 .. 100000000000`); exclusivo para `admin`. | **No** |
| **Precio minorista** | `products` | `retail_cents` (`unsignedBigInteger`) | Obligatorio. Precio unitario en centavos enteros (`1–2` unidades del mismo SKU). | **No** |
| **Precio mayorista** | `products` | `wholesale_cents` (`unsignedBigInteger`) | Obligatorio. Precio unitario en centavos enteros (`3+` unidades acumuladas del mismo SKU). | **No** |
| **Presentación Unidad** | `products` | `sell_unit` (`boolean`, default `true`) | Obligatorio booleano (`1` unidad). | **No** |
| **Presentación Docena** | `products` | `sell_dozen` (`boolean`, default `false`) | Obligatorio booleano (equivale siempre a `12` unidades en servidor). | **No** |
| **Presentación Caja + U/Caja** | `products` | `sell_box` (`boolean`) + `units_per_box` (`unsignedInteger`, nullable) | Si `sell_box = true`, `units_per_box` es **obligatorio** (`1 .. 100000`). Todo producto activo requiere al menos una presentación (`U`, `D` o `C`). | **No** |
| **Stock controlado o ilimitado** | `stocks` + `inventory_movements` (`PUT /api/branches/{branch}/stocks/{product}/configure`) | `branch_id`, `product_id`, `mode` (`controlled` \| `unlimited`), `units` + `reason` | **Desacoplado por sucursal:** `POST /api/admin/products` **no** recibe stock. Configurar stock exige **sucursal asignada al admin**, `reason` obligatorio (máx. 255) y: si es `controlled`, `physical_units` entero `>= 0`; si es `unlimited`, **sin cantidad** (`null`). | **No** |

### 1.2 Conclusiones técnicas del modelo de datos
1. **No se propone ningún campo adicional en la base de datos:** todos los atributos solicitados ya existen en `products` y `stocks` (además de `brand`, `description`, `image_urls` y `active` ya disponibles como opcionales).
2. **No existen precios separados por docena/caja, VIP ni ofertas en `products`:** el backend convierte docenas (`×12`) y cajas (`×units_per_box`) a unidades y aplica `retail_cents` (`1–2 u.`) o `wholesale_cents` (`3+ u.`). Por ello la cuadrícula captura precios **unitarios** claros en `Bs.` evitando confusiones.
3. **Relación Producto ↔ Stock por Sucursal al guardar lotes:**
   - **Sin tocar el backend actual:** el frontend puede crear cada producto válido (`POST /api/admin/products` → `201 { id }`) y, si la fila define stock inicial (`Ilimitado` o `Controlado`) para la sucursal seleccionada en la barra superior, encadenar `PUT /api/branches/{branch}/stocks/{id}/configure` con `reason: "Alta inicial en lote"`. Si falla el segundo paso, la fila queda marcada como *«Producto creado · Stock pendiente de reintentar»* sin duplicar el SKU.
   - **Alternativa coordinada con Codex (opcional en fase futura):** un endpoint transaccional por lote `POST /api/admin/products/batch` solo si el negocio desea atomicidad total de 50 filas en una única petición HTTP.

---

## 2. Comparativa de las Tres Propuestas Visuales (`1366 × 768`)

### Propuesta A — Planilla Integral Compacta en Una Sola Vista
- **Distribución (`1366 × 768`):** Pliega automáticamente el menú lateral a `60–64 px`, liberando `~1276 px` para mostrar las **11 columnas completas en una sola tabla plana sin scroll horizontal** (`#`, `SKU Exacto *`, `Cód. Fábrica`, `Nombre *`, `Categoría`, `Costo`, `Minorista *`, `Mayorista *`, `Empaque U·D·C + U/Cj`, `Stock Sucursal` y `Validación por Fila`).
- **Fortaleza:** Máxima fidelidad a Excel puro; permite ver y editar 10, 20 o 50 filas con teclado (`Tab`, `Enter`, `Flechas`, `Espacio`, `Ctrl+V`) sin paneles adicionales.

### Propuesta B — Grilla Limpia + Inspector Lateral de Validación y Pegado (Split-View)
- **Distribución (`1366 × 768`):** Conserva el menú lateral expandido (`228–232 px`), deja a la izquierda las **9 columnas esenciales de pegado desde Excel** sin barra horizontal y añade a la derecha un **Inspector fijo (`284 px`)** con:
  1. Lista clicable de todos los errores y SKUs duplicados del lote (`F6` salta al siguiente error).
  2. Edición cómoda de presentaciones (`Unidad`, `Docena`, `Caja` + `U/Caja`), stock inicial por sucursal y campos opcionales existentes (`Marca`).
  3. Guía visual del orden de columnas para copiar y pegar con `Ctrl+V` desde Excel.
- **Fortaleza:** Muy intuitiva para resolver conflictos y errores fila por fila sin saturar de controles pequeños cada celda.

### Propuesta C — Visor Oscuro Cabana `#263746` + Reglas Masivas por Defecto y Columnas Agrupadas
- **Distribución (`1366 × 768`):** Incorpora una **cabecera oscura `#263746` de alto contraste** (homogénea con el visor aprobado del POS), una **cinta de reglas aplicadas automáticamente al pegar desde Excel** (ej. *Sucursal Central + Todos con Stock Ilimitado + Unidad/Docena activas*), **pestañas de filtro rápido** (`Todas (50)` | `Solo con errores / SKU duplicados (4)` | `Listas (5)` | `Vacías`) y **encabezados agrupados en 3 bloques contables** (`1. Identificación`, `2. Precios Unitarios Bs. + Margen %`, `3. Presentaciones y Stock`).
- **Fortaleza:** La más rápida para lotes grandes de **20 o 50 productos** provenientes de facturas/Excel de importación donde la mayoría comparte modalidad de stock (`Ilimitado`) y presentaciones base.
