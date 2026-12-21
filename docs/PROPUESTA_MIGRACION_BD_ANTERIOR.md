# Propuesta: migrar desde la base del sistema anterior

Estado: **propuesta para conversar con Javier y el dueño**. No hay nada implementado, no se pidió acceso y no se conoce todavía qué sistema se usa hoy.

## Situación actual

El Sprint 05 prepara la migración de **814 productos a partir de un Excel exportado**. La importación al catálogo está bloqueada a propósito; por ahora solo hay vista previa y conciliación (ver [IMPORTACION.md](../backend/IMPORTACION.md)). Hay tres límites:

- `STOCK_POR_SUCURSAL` es texto libre, por ejemplo `Sucursal Central: 36 u.`. Se interpreta de forma provisional y nunca se vincula solo.
- La conciliación de stock por sucursal sigue pendiente, y es lo que impide confirmar la importación.
- La comparación se hizo contra el catálogo local de desarrollo, no contra el sistema en producción.

## Propuesta

Si el negocio puede darla, usar como fuente principal **una copia de la base del sistema anterior**, y dejar el Excel como validación.

| | Excel exportado | Copia de la base anterior |
|---|---|---|
| Stock por sucursal | Texto que hay que interpretar | Números por sucursal |
| Datos | Lo que se exportó | Códigos, presentaciones, costos, precios e historial, si existen |
| Errores manuales | Posibles: celdas editadas, ceros iniciales del SKU perdidos | Menores: datos como los guarda el sistema |
| Repetir antes del corte | Pedir otro Excel cada vez | Reimportar o migrar solo lo que cambió |

## Condiciones

1. **No tocar producción.** Pedir un respaldo de la base o, como máximo, un usuario de solo lectura. Trabajar siempre sobre una copia local.
2. **Nada al repositorio.** El repositorio es público: ni la copia de la base, ni credenciales, ni datos reales. Todo eso se guarda fuera del repo.
3. **Permiso y licencia.** Confirmar qué sistema es y si el proveedor permite extraer los datos o tiene que entregar la exportación.
4. **Esquema desconocido.** Antes de escribir el importador hay que mapear tablas, codificación de texto, monedas y el formato del SKU, que es exacto y conserva los ceros iniciales.
5. **El Excel no se descarta.** Sirve para comprobar que lo migrado desde la base coincide.

## Pasos sugeridos

1. Preguntar a Javier o al dueño qué sistema usan hoy y si pueden entregar una copia de la base.
2. Mapear el esquema anterior contra [MODELO_BASE_DATOS.md](MODELO_BASE_DATOS.md): productos, presentaciones, sucursales y stock.
3. Escribir un lector que cargue la copia en la zona temporal de importación que ya existe (`catalog_import`), reutilizando la vista previa y la conciliación actuales.
4. Comparar el resultado con el Excel y revisar las diferencias.
5. Conciliar el stock por sucursal, aprobar e importar.
6. Hacer el corte final con una última migración de lo que cambió y, si se decide, un periodo corto en paralelo.
