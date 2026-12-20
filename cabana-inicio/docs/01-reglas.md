# Reglas del proyecto

## Confirmadas
- Catálogo existente de Apps Script; Excel exportado con SKU, código de fábrica, nombre, costos, precios, presentaciones y stock por sucursal.
- SKU es el código detectado por el lector; código de fábrica es referencia interna. SKU alfanuméricos también deben conservarse íntegros.
- Precio de compra, público y mayorista. 1 o 2 unidades del mismo SKU: público; 3 o más: mayorista para todas sus unidades. Recalcular al aumentar o disminuir; no sumar SKU distintos.
- Venta en unidad, docena o caja según producto. Inventario se descuenta en unidades; una docena equivale a 12. La equivalencia de caja se toma del producto, sin inventarla.
- Por ahora el negocio opera con **una sola sucursal**. Laravel será el proyecto principal de desarrollo y despliegue; se conservan el backend y las pantallas existentes.
- La sucursal puede tener cuatro, seis o más cajeras simultáneas, sin límite fijo de cuatro. Cada cajera trabaja en su propia caja, con apertura, sesión y cierre individuales. Todas las cajas comparten el inventario de esa sucursal; la cantidad de cajas debe poder administrarse.
- Se conservan los identificadores, asignaciones, tablas e historia de sucursales existentes. La simplificación visual no autoriza borrar, unir, trasladar o reasignar datos; cualquier conciliación requiere revisión previa. El acceso por asignación y las validaciones del servidor continúan vigentes.
- Efectivo y QR se informarán por separado cuando se defina e implemente QR; no está integrado actualmente.
- Equipo: Codex backend; Antigravity frontend.

## Propuestas por validar
- Una única sesión activa por caja y responsable; permisos y cambio de turno.
- El descuento de stock al confirmar la venta y el control simultáneo con transacciones.
- Pago QR, impresión, anulación, devoluciones, descuentos, venta con stock cero y pagos mixtos: definir con el negocio y revisar el código anterior.
- Tratamiento de presentación por caja o docena cuando existan precios específicos; el Excel solo expone precio público y mayorista, no asumir un precio adicional.
- Sucursal exacta y equivalencia de `STOCK_POR_SUCURSAL`: inspeccionar datos originales antes de importar. El resumen en texto no reemplaza una tabla normalizada.
- Importación de imágenes y permiso de acceso a sus enlaces. Precio VIP/oferta y campos restantes del Excel: conservarlos en fuente, consultar destino antes de descartarlos.
- Aclarar si precio de compra es por unidad y cómo resolver costo en moneda extranjera.

## Integridad
- Precios históricos de venta conservados aunque cambie el catálogo.
- Validación y cálculo definitivos en servidor; frontend puede mostrar una estimación.
- Mantener trazabilidad de caja, cajera, sucursal y venta. Pagos pendientes no se marcan confirmados sin verificación del proveedor.
- Múltiples cajas deben operar sin vender stock ya consumido por otra operación concurrente.
