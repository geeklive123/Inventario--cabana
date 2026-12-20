# Plan inicial y coordinación

La decisión vigente es operar inicialmente una sola sucursal con múltiples cajas individuales, usando Laravel como proyecto principal. El plan de unificación, conservación de datos y despliegue está en [03-unificacion-laravel.md](03-unificacion-laravel.md); la estructura y los datos existentes se mantienen hasta terminar la revisión y las pruebas.

## Primer entregable verificable
1. Elegir repositorio y configurar entorno Laravel/PHP/Composer; tecnologías y versiones a confirmar tras revisar pizzería.
2. Crear autenticación, roles iniciales y sucursales de prueba.
3. Importar primero a una zona temporal: validar SKU duplicados, tipos, precios, habilitación de venta y desglose de stock. Generar reporte antes de aceptar. Nunca cambiar el archivo fuente.
4. Implementar catálogo y búsqueda por SKU, inventario por sucursal y sesión de caja.
5. Implementar venta en efectivo con precio calculado en servidor, registro de líneas y descuento transaccional.
6. Arqueo/cierre y pruebas. QR e impresión real requieren revisar integración anterior y equipos.

El cronograma de dos días es una meta, no una garantía de producción. La importación final se hará solo al contar con fuentes, respaldos y conciliación.

## Contrato inicial propuesto frontend/backend
- Buscar SKU: entrada SKU exacto y sucursal autorizada; salida producto, presentaciones permitidas, stock disponible, precios y estado.
- Calcular venta: líneas SKU, presentación y cantidad; servidor convierte a unidades, agrupa por SKU y retorna precio por unidad, subtotal y total. Confirmar cómo agrupar presentaciones antes de implementar.
- Confirmar venta: sesión de caja abierta, líneas y método de pago. Servidor vuelve a validar datos, recalcula y actualiza stock de forma atómica. Ante stock insuficiente, devuelve error sin venta parcial.
- Cierre: totales de ventas y pagos por método, efectivo esperado y conteo. Los QR no se suman al efectivo físico.

## Validaciones mínimas
- 1 y 2 unidades público; 3 y 4 mayorista; bajar 3 a 2 vuelve a público; SKU distintos no se mezclan.
- SKU con letras, ceros iniciales y códigos largos se preservan.
- Equivalencia por caja correcta; ventas concurrentes sin stock negativo.
- Dos cajas en una sucursal, cierres independientes, permisos y aislamiento entre sucursales.
- Importación repetida no genera duplicados: política de actualización y reconciliación pendiente de acordar.
