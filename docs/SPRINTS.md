# Estado de sprints y fases

Este documento registra alcance de código y pruebas; no implica aceptación comercial ni preparación para producción.

| Etapa | Estado | Resultado y pendientes |
| --- | --- | --- |
| Sprint 01 — fundamentos | Implementado para desarrollo | Sesiones, roles básicos, usuarios, sucursales y cajas. Faltan decisiones definitivas de permisos, seguridad y acceso. |
| Sprint 02 — productos | Implementado para desarrollo | SKU texto, catálogo, presentaciones y precios exactos. Falta validar costos, imágenes y reglas comerciales. |
| Sprint 03 — inventario | Implementado para desarrollo | Stock por sucursal, controlado/ilimitado, conteos y movimientos. Falta validar concurrencia definitiva. |
| Sprint 04 — ventas y caja | Implementado para desarrollo | Efectivo, caja individual, cierres e idempotencia. Falta el flujo comercial integral y pruebas de concurrencia en infraestructura definitiva. |
| Sprint 05 — migración | Vista previa y conciliación; carga bloqueada | Los 814 productos originales no están confirmados. Falta conciliación y política de actualización. |
| Sprint 06 — reportes | Implementado para desarrollo | Ventas, productos, caja, inventario y movimientos. Períodos en America/La_Paz; permisos y agrupación requieren confirmación y MariaDB requiere pruebas dedicadas. |
| Fase 1 — unificación Laravel | Integración local verificada | React compilado desde Laravel, login, panel y cajas verificados con SQLite ficticio. `backend/` es fuente canónica tras revisión confirmada; `frontend/` se conserva como respaldo. |
| QR y pagos | Futuro; sin implementar | Sin banco, validación ni tablas específicas. Requiere definición y revisión de referencia. |
| Impresión | Futuro; sin implementar | Sin conexión a impresoras ni tablas específicas. Requiere definición y pruebas de dispositivos. |

Antes de producción: recuperación y evaluación separada de MariaDB, pruebas con una instancia dedicada, respaldo y restauración, concurrencia de 4–6 o más cajeras, seguridad, conciliación de datos y aceptación del negocio. No se ha desplegado a SiteGround.
