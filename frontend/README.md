# Mundo Juguete — Frontend (Sprints 01 al 06)

Interfaz web moderna y responsive construida con **React 19 + TypeScript + Vite**, conectada mediante sesión web, protección CSRF e idempotencia (`Idempotency-Key`) con el backend Laravel existente (`backend/`) sin modificarlo.

## Requisitos previos

1. Cuando la base local `mundo_juguete_dev` esté operativa, iniciar Laravel en `http://127.0.0.1:8000`. *(No iniciar ni forzar recuperación sobre una instancia MariaDB afectada hasta completar su evaluación).*
2. Node.js 20+ instalado. *(Nota para PowerShell con política de scripts restringida: usar `npm.cmd` en lugar de `npm`).*

## Cómo iniciar el frontend

```powershell
cd C:\Dev\Mundo-Juguete\frontend
npm.cmd install
npm.cmd run dev
```

Abrir en el navegador exactamente:

- **`http://127.0.0.1:5173`**

> **Modo sin conexión para Sprint 05 (exclusivo de desarrollo):** Únicamente cuando la aplicación corre en entorno de desarrollo (`import.meta.env.DEV`), si el servidor temporal está detenido, la pantalla inicial ofrece el botón **«Abrir vista previa simulada — Sprint 05 (Sin conexión) · Solo desarrollo»** con datos ficticios claramente identificados. Este acceso sin sesión y el respaldo automático a datos simulados quedan desactivados en compilaciones de producción (`npm.cmd run build`).

## Comandos de verificación

- Ejecutar pruebas automatizadas: `npm.cmd test`
- Compilar versión de producción: `npm.cmd run build`

## Pantallas incluidas

- **Sprint 01 — Fundamentos:** Inicio de sesión con CSRF en memoria, panel principal por rol, gestión de usuarios, asignación de sucursales, administración de sucursales, cajas por sucursal y selección/apertura de caja.
- **Sprint 02 — Productos:** Catálogo paginado por sucursal, lectura por SKU exacto (`encodeURIComponent`), disponibilidad (`Controlado`, `Ilimitado`, `Sin configurar`) y alta/edición completa `PUT` para administradores con `cost_cents` confidencial.
- **Sprint 03 — Inventario:** Inventario por producto y sucursal, configuración inicial, entradas/ajustes/conteos con motivo obligatorio y 3 pestañas históricas (`Movimientos / Kárdex`, `Ventas históricas` y `Bitácora de modalidad`) sin duplicar cambios de modalidad.
- **Sprint 04 — POS y Caja:** Punto de Venta con cotización del servidor (`Público` vs `Mayorista 3+`), cobro en efectivo con `received_cents` e `Idempotency-Key`, recuperación segura en memoria ante corte de conexión (mantiene clave y cuerpo al cambiar de pantalla dentro de la SPA, con advertencia explícita de que **no se persiste al recargar o cerrar el navegador**), ingresos/egresos justificados, cierre con diferencia e importes históricos `null` como `No disponible` (QR e impresión deshabilitados).
- **Sprint 05 — Migración y Conciliación (814 productos, solo Admin):**
  - Vista previa comparativa (`/api/admin/catalog-imports/{id}/preview`) con respaldo automático a **modo de datos simulados claramente identificado** si el backend temporal no está activo.
  - Clasificación y filtros por **Productos nuevos**, **Coincidencias exactas** y **Conflictos** (colación, espacios en SKU, diferencias con catálogo, fórmulas), más revisiones de código de fábrica, precios/costos, presentaciones, imágenes e **incidencias de stock por sucursal**.
  - Detalle por fila con registro de propuestas revisables de stock por sucursal (`quantity_units` entero `>= 0` o `null` desconocido con nota obligatoria, estado `pending_review`), visor de columnas originales `raw` y consulta de reportes de huellas (manejando `503` si la migración de reportes sigue pendiente).
  - **Confirmación de importación de los 814 productos permanentemente deshabilitada.**
- **Sprint 06 — Reportes por sucursal (`ReportsPreviewScreen.tsx` conectado al backend):**
  - Selección de sucursal autorizada (`/api/branches`) y período `from`/`to` (`AAAA-MM-DD`, máximo 366 días inclusivos) con paginación (`page`, `per_page`), estados de carga, vacíos y errores `401/403/404/422`.
  - **Reportes financieros (provisionalmente solo `admin` asignado):**
    - `GET /api/branches/{branch}/reports/sales`: ventas por fecha UTC, caja y cajera con resumen del período y filtros `register_id` / `cashier_id`.
    - `GET /api/branches/{branch}/reports/products`: unidades y subtotales históricos por SKU (sin recalcular precios actuales ni utilidad/margen).
    - `GET /api/branches/{branch}/reports/cash`: aperturas, ventas en efectivo, ingresos, egresos y cierres físicos con sumas conocidas parciales cuando existen importes históricos `null` (`No disponible`, sin sumar eventos para fabricar un saldo del período).
  - **Reportes de inventario (`admin` y `cashier` asignados):**
    - `GET /api/branches/{branch}/inventory`: estado actual distinguiendo `Controlado`, `Ilimitado` y `Sin configurar` sin cantidades inventadas ni valorización (excluye inactivos para cajera).
    - `GET /api/branches/{branch}/reports/inventory-movements`: movimientos paginados con filtros `type`, `user_id` y `product_id`, mostrando unidades vendidas en `Ilimitado` sin saldo numérico ficticio.

## Conversión de horarios en filtros de reportes (`UTC` vs. zona comercial pendiente)

- El frontend envía `from=AAAA-MM-DD` y `to=AAAA-MM-DD` tal como se seleccionan, sin desplazamientos silenciosos desde el huso horario del navegador.
- El backend evalúa el período en **`UTC`** (`timezone: "UTC"`): incluye desde `from 00:00:00 UTC` (`>=`) y excluye `(to + 1 día) 00:00:00 UTC` (`<`).
- **No debe asumirse que UTC es la hora local de Bolivia:** la zona comercial de Bolivia (`America/La_Paz`, `UTC−04:00` sin horario de verano) aún está pendiente de confirmación en el backend. En referencia `UTC−04:00`, el corte `00:00:00 UTC` corresponde a las **`20:00:00` del día anterior**, por lo que ventas, movimientos o cierres registrados después de las `20:00` locales quedan fechados en el día UTC siguiente.
- Las marcas `occurred_at` y `created_at` devueltas por el servidor se muestran explícitamente con sufijo `UTC` sin reinterpretarlas como hora local del sistema operativo.

## Limitación ante recarga o cierre del navegador en cobros inciertos (POS)

- Cuando una solicitud `POST /api/sales` sufre un corte de red con respuesta incierta, la `Idempotency-Key`, el cuerpo exacto de la venta y el carrito se conservan **en memoria de la pestaña activa** (incluso al navegar entre pantallas de la aplicación) y se registra un aviso `beforeunload`.
- **No está protegido frente a recarga completa (F5) o cierre del navegador:** no se almacena la clave ni el carrito en `localStorage`/`sessionStorage`. Si la pestaña se recarga o se cierra, el estado en memoria se pierde; antes de volver a escanear los productos (lo que generaría una nueva `Idempotency-Key` no deduplicable), la cajera debe verificar las ventas de su sesión activa en **«Movimientos y cierres»**.
