# Propuesta: migrar desde la base del sistema anterior

Estado: **propuesta para conversar con Javier y el dueño**. No hay nada implementado y no se pidió acceso. Según [01-reglas.md](../cabana-inicio/docs/01-reglas.md), el catálogo actual está hecho con **Apps Script**, así que la fuente probablemente sea una planilla de Google y no una base de datos clásica. Hay que confirmarlo.

## Situación actual

El Sprint 05 prepara la migración de **814 productos a partir de un Excel exportado**. La importación al catálogo está bloqueada a propósito; por ahora solo hay vista previa y conciliación (ver [IMPORTACION.md](../backend/IMPORTACION.md)). Hay tres límites:

- `STOCK_POR_SUCURSAL` es texto libre, por ejemplo `Sucursal Central: 36 u.`. Se interpreta de forma provisional y nunca se vincula solo.
- La conciliación de stock por sucursal sigue pendiente, y es lo que impide confirmar la importación.
- La comparación se hizo contra el catálogo local de desarrollo, no contra el sistema en producción.

## Propuesta

Si el negocio puede darla, usar como fuente principal **una copia de los datos del sistema anterior** (la planilla de Apps Script o la base que use), y dejar el Excel como validación.

| | Excel exportado | Copia de la base anterior |
|---|---|---|
| Stock por sucursal | Texto que hay que interpretar | Números por sucursal |
| Datos | Lo que se exportó | Códigos, presentaciones, costos, precios e historial, si existen |
| Errores manuales | Posibles: celdas editadas, ceros iniciales del SKU perdidos | Menores: datos como los guarda el sistema |
| Repetir antes del corte | Pedir otro Excel cada vez | Reimportar o migrar solo lo que cambió |

## Condiciones

1. **No tocar producción.** Pedir una copia de la planilla o un respaldo de la base o, como máximo, acceso de solo lectura. Trabajar siempre sobre una copia local.
2. **Nada al repositorio.** El repositorio es público: ni la copia de la base, ni credenciales, ni datos reales. Todo eso se guarda fuera del repo.
3. **Permiso y licencia.** Confirmar qué sistema es y si el proveedor permite extraer los datos o tiene que entregar la exportación.
4. **Esquema desconocido.** Antes de escribir el importador hay que mapear tablas, codificación de texto, monedas y el formato del SKU, que es exacto y conserva los ceros iniciales.
5. **El Excel no se descarta.** Sirve para comprobar que lo migrado desde la base coincide.

## Pasos sugeridos

1. Preguntar a Javier o al dueño qué sistema usan hoy y si pueden entregar una copia de la planilla o de la base.
2. Mapear el esquema anterior contra [MODELO_BASE_DATOS.md](MODELO_BASE_DATOS.md): productos, presentaciones, sucursales y stock.
3. Escribir un lector que cargue la copia en la zona temporal de importación que ya existe (`catalog_import`), reutilizando la vista previa y la conciliación actuales.
4. Comparar el resultado con el Excel y revisar las diferencias.
5. Conciliar el stock por sucursal, aprobar e importar.
6. Hacer el corte final con una última migración de lo que cambió y, si se decide, un periodo corto en paralelo.

## Pendiente: precios según el dólar

Hoy el costo y los precios público y mayorista son valores fijos en bolivianos (centavos) que escribe el administrador. No hay tipo de cambio ni recálculo. Las reglas ya dejan abierto *"cómo resolver costo en moneda extranjera"*, y la vista previa del Excel marca cada producto con *"Confirmar unidad y moneda del costo"*.

Si el negocio calcula los precios a partir del dólar, hay que confirmar:

1. Si el costo de compra está en dólares y si es por unidad.
2. Qué tipo de cambio usan: oficial, paralelo o uno fijado por ellos, y quién lo actualiza.
3. La fórmula, por ejemplo costo × tipo de cambio × (1 + margen), con margen distinto para precio público y mayorista.
4. Si al cambiar el dólar los precios se recalculan solos o el administrador revisa y aprueba antes de aplicarlos.
5. El redondeo, por ejemplo a 0,50 o a 1 Bs.

La planilla de Apps Script puede tener ya esa fórmula; conviene revisarla al recibir la copia. Las ventas guardan el precio con que se vendieron, así que recalcular el catálogo no altera ventas pasadas.
