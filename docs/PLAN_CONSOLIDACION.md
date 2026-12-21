# Plan de consolidación — próxima sesión

## Punto de partida

El propietario aprobó la prueba física del piloto local: venta en efectivo registrada desde el POS, un comprobante de cliente automático sin diálogo, importes y corte correctos. Esta validación no aprueba impresión QR ni uso en producción. La prueba automatizada anterior pasó con 84 pruebas PHP y 978 aserciones, 37 pruebas React y compilación Vite; el paquete JavaScript mantiene aviso de tamaño. El servidor 8087 fue detenido al cierre.

Al cierre, `feature/qr-backend` está en `4d8efb0`; `integration/qr-pos` en `29de0ba`; `feature/impresion` incluye esa integración y termina el piloto en `52cb547` antes del commit de este documento; `feature/ui-cabana` está en `d405130`. Antigravity tiene cambios sin registrar en su worktree: `App.tsx`, `utils/env.ts` y cuatro archivos nuevos de la vista preliminar de rediseño POS. El estado puede cambiar; volver a comprobarlo y coordinar antes de tocar esos archivos. `main` permanece en `d4240bb`. No se fusionó ninguna rama en esta fase de cierre.

## Antes de integrar

1. Confirmar con Antigravity que terminó y registró sus cambios; inspeccionar también archivos sin guardar y estado de Git. No copiar ni sobrescribir su worktree. Identificar mediante `git merge-base`, `git log` y comparación de cambios qué commits de UI faltan en `feature/impresion`; esta última ya incluye `12edf83`, pero **no** `d405130` ni lo pendiente posterior.
2. Acordar la rama y el entorno de integración de la próxima sesión y reutilizar los existentes cuando sea posible. `backend/` seguirá siendo fuente canónica, `frontend/` se conserva como respaldo. Crear un punto de recuperación verificable de código y revisar respaldos/restauración de los datos de prueba relevantes, excluyendo claves y datos sensibles; no copiar ni alterar las copias de recuperación de MariaDB. No borrar bases ni cambiar puertos ajenos.
3. Revisar el código común antes de fusionar: `backend/resources/js/pos/App.tsx`, POS, `api/client.ts`, estilos y pruebas; rutas/controladores, servicio POS y contratos de QR e impresión. Revisar especialmente acceso a sucursales, sesiones, carrito, idempotencia, stock e incidencias. Resolver conflictos por partes, nunca reemplazar archivos completos sin comparar.

## Integración y validación propuestas

1. Integrar los commits revisados de Antigravity sobre una rama de integración acordada, conservando ambos historiales. Verificar la cola del piloto contra cambios de venta; no extrapolar su ruta fija, credencial local o SQLite a producción. Mantener la salida por defecto en una copia cliente y conservar historial; segunda copia configurable y reimpresión individual son futuras.
2. Ejecutar compilación, suites PHP y React con bases y datos ficticios aislados. Verificar acceso, seis cajas, apertura/cierre, SKU, precios, efectivo, inventario controlado/ilimitado, solicitud repetida, una venta/un trabajo/un corte y fallo de impresora. Probar seguridad y concurrencia InnoDB solo en una base dedicada autorizada; SQLite no demuestra bloqueos MySQL.
3. Verificar la integración QR mediante simulación aislada de extremo a extremo, recuperación e incidencias. La finalización real continúa bloqueada hasta obtener garantías bancarias de correlación, aprobar diseño y realizar pruebas autorizadas. No conectar el banco real ni tratar un QR pendiente como venta.
4. Probar registro rápido de productos y su contrato backend/frontend sin tocar datos reales. Mantener aislada la importación temporal de 814 productos; no importar al catálogo operativo hasta conciliar stock por sucursal y obtener aprobación. Verificar imágenes y códigos con archivos ficticios.
5. Revisar el agente definitivo Cabana Print: asignación por computadora/caja, identidad protegida, cola durable, prevención de duplicados, trabajos inciertos, inicio automático, instalador para seis computadoras y soporte de Star/otros modelos. Aprobar por separado implementación e instalación; no suponer que el piloto local ya resuelve estos puntos.
6. Una vez revisados los resultados, preparar un informe y solicitar aprobación específica antes de fusionar a `main` o desplegar. Planificar respaldo, migraciones aditivas, configuración de SiteGround, reversión y aceptación física de impresión. Nunca conectar MariaDB original, banco o impresoras de producción durante pruebas aisladas.

## Pendientes funcionales

* Impresión automática de una venta QR **solo después** de confirmación bancaria y finalización válida de la venta.
* Agente definitivo, instalador y configuración individual de las seis computadoras; una sola copia por defecto y segunda copia opcional administrable.
* Reimpresión individual autorizada, marcada y auditada; recuperación y resolución segura de trabajos inciertos sin crear otra venta ni reimprimir a ciegas.
* Consolidación de ramas y aprobación antes de `main`; revisión del rediseño pendiente de Antigravity.
* Registro rápido de productos, imágenes y conciliación/importación futura; preservación del Excel y `importacion_prueba.sqlite`.
