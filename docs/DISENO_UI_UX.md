# Diseño UI/UX Definitivo Aprobado — Importadora Cabana

> **Estado del documento:** **Fase 01 (Login) y Fase 02 (Panel Principal, Menú Lateral y Punto de Venta) integradas** en `C:\Dev\Mundo-Juguete\backend\resources\js\pos\` (20/12/2026), conservando intacto `frontend/` como respaldo y sin modificar API, migraciones, modelos ni reglas de negocio.

---

## 1. Resumen de decisiones aprobadas por módulo

| Área / Módulo | Selección aprobada | Reglas clave de implementación |
| --- | --- | --- |
| **Login** | **Propuesta C** (tarjeta única centrada) | **Únicamente 4 elementos:** marca provisional en texto `Importadora Cabana`, campo `Correo electrónico`, campo `Contraseña` y botón `Ingresar`. Sin columna lateral, sin subtítulos extensos y sin chips de cuentas demo. |
| **Menú lateral** | **Propuesta A ajustada (`228–236 px`)** | Ancho fijo de **`232 px`** en escritorio (`#263746`), dejando `1134 px` libres en monitores `1366 × 768`. Indicador activo `#00A9E8` (`3px` izquierda), fondo activo `#1D2B38` y puesto de caja compacto. |
| **Panel principal** | **Propuesta A** | Fondo `#F4F6F9`, tarjetas blancas `#FFFFFF` con borde `#E2E8F0`, indicadores operativos claros y accesos directos con botones `#007EBA`. |
| **Punto de Venta (POS)** | **Propuesta A + Visor oscuro de Propuesta B** | Optimizado para **lector de código de barras y teclado**, tabla compacta en carrito, **visor oscuro `#263746` de alto contraste para Total a cobrar** (`38px–40px`, `#FFFFFF`, `tabular-nums`) y botones de **Efectivo** (activo) y **QR** (claramente diferenciado y deshabilitado hasta contar con integración bancaria). |
| **Productos e Inventario** | **Propuesta C** (tablas compactas) + **Grilla rápida estilo Excel** | Filas de alta densidad (`36px`, `padding: 6px 10px`) para catálogo e inventario, más vista administrativa de **Registro rápido de productos estilo Excel** con **mínimo 10 filas iniciales** y opción de agregar más filas usando el endpoint existente `POST /api/admin/products`. |
| **Cajas y Reportes** | **Propuesta A** | Jerarquía clara en selección/apertura de caja, movimientos, arqueos/cierres (`No disponible` en históricos `null`) y reportes en bolivianos (`Bs.`). |
| **Marca provisional** | **Texto limpio `Importadora Cabana`** | Mientras se entrega el logotipo original, se muestra únicamente el nombre **Importadora Cabana** en tipografía limpia, **sin inventar isotipos, iconos ni deformar formas**. |

---

## 2. Paleta corporativa y variables CSS centralizadas

Todos los colores se centralizan en `:root` dentro de `backend/resources/js/pos/styles/app.css`. Quedan prohibidos degradados (`linear-gradient`, `radial-gradient`), animaciones decorativas y saturación con amarillo o naranja.

### 2.1 Tokens oficiales (`:root`)

```css
:root {
  /* Paleta corporativa Importadora Cabana */
  --cb-brand-blue: #00A9E8;     /* Azul Cabana: bordes de foco, indicador activo lateral */
  --cb-brand-yellow: #FFE000;   /* Amarillo Cabana: micro-filete superior de 3px únicamente */
  --cb-brand-orange: #FF9800;   /* Naranja: punto indicador de tarifa Mayorista (3+ u.) */
  --cb-graphite: #30343B;       /* Gris grafito: texto principal e importes sobre claro */
  --cb-white: #FFFFFF;          /* Blanco puro: tarjetas, formularios, tablas e inputs */

  /* Paleta de interfaz */
  --cb-bg: #F4F6F9;             /* Fondo general */
  --cb-surface: #FFFFFF;        /* Tarjetas y formularios */
  --cb-surface-subtle: #F8FAFC; /* Cabeceras de tabla compacta y hover de fila */
  --cb-sidebar-bg: #263746;     /* Menú lateral y visor oscuro de Total POS */
  --cb-sidebar-surface: #1D2B38;/* Puesto de caja e ítem activo en menú lateral */
  --cb-sidebar-border: #33485B; /* Separadores internos sobre #263746 */

  --cb-primary: #007EBA;        /* Botones principales (Ingresar, Cobrar en efectivo, Guardar) */
  --cb-primary-hover: #00689B;  /* Hover sólido de botón principal */
  --cb-blue-soft: #EAF6FC;      /* Azul suave: foco suave, chips SKU, selección activa */
  --cb-blue-border: #BAE6FD;    /* Borde complementario para azul suave */

  --cb-border: #E2E8F0;         /* Bordes generales de tarjetas, celdas e inputs */
  --cb-border-strong: #CBD5E1;  /* Bordes de controles interactivos y grilla Excel */
  --cb-text: #30343B;           /* Texto primario */
  --cb-text-secondary: #64748B; /* Texto secundario y etiquetas auxiliares */

  /* Estados semánticos */
  --cb-success: #16A34A;        /* Éxito, sesión abierta, cambio válido, fila guardada */
  --cb-success-soft: #F0FDF4;
  --cb-success-border: #BBF7D0;
  --cb-success-ink: #15803D;

  --cb-danger: #DC2626;         /* Error HTTP, validación fallida, diferencia negativa */
  --cb-danger-soft: #FEF2F2;
  --cb-danger-border: #FECACA;
  --cb-danger-ink: #B91C1C;

  --cb-warning: #F59E0B;        /* Advertencia, cobro incierto pendiente, avisos operativos */
  --cb-warning-soft: #FFFBEB;
  --cb-warning-border: #FDE68A;
  --cb-warning-ink: #B45309;

  /* Geometría y tipografía */
  --cb-sidebar-width: 232px;    /* Aprobado dentro del rango 228–236 px */
  --cb-radius-sm: 6px;
  --cb-radius-md: 8px;
  --cb-radius-lg: 10px;
  --cb-shadow-sm: 0 1px 2px rgba(48, 52, 59, 0.05);
  --cb-font-sans: 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif;
  --cb-font-mono: ui-monospace, 'Cascadia Mono', 'SFMono-Regular', Menlo, Consolas, monospace;
}
```

---

## 3. Especificación detallada de requisitos aprobados

### 3.1 Marca provisional (`BrandLogo.tsx`)

- **Mientras se entrega el archivo oficial del logotipo:** renderiza exclusivamente el texto **`Importadora Cabana`** con peso tipográfico `800` (`#FFFFFF` en el menú lateral `#263746` y `#30343B` en la tarjeta blanca del Login), acompañado únicamente por una discreta línea divisoria institucional, **sin iconos de juguetes, sin iniciales inventadas y sin figuras geométricas que simulen un logo**.
- **Preparado para el logotipo definitivo:** el componente aceptará una ruta estática opcional (`/images/logo-importadora-cabana.svg` o `.png`) con `object-fit: contain` y proporciones intactas en cuanto el negocio entregue el archivo original.

### 3.2 Inicio de sesión minimalista (Propuesta C + Requisito 1)

- Fondo completo `#F4F6F9`, tarjeta única centrada `#FFFFFF` (`max-width: 400px`, `padding: 28px`, `border: 1px solid #E2E8F0`, borde superior sólido `4px` en `#00A9E8`).
- Contiene **únicamente**:
  1. Nombre provisional **`Importadora Cabana`** centrado en la cabecera.
  2. Campo **`Correo electrónico`** (`type="email"`, `autoFocus`).
  3. Campo **`Contraseña`** (`type="password"`).
  4. Botón principal **`Ingresar`** (`#007EBA`, ancho `100%`, altura `44px`, texto blanco `#FFFFFF`), más el banner de error de credenciales cuando el servidor responda `422/401/429`.
- Se retiran la columna lateral descriptiva y el bloque de chips de cuentas de demostración.

### 3.3 POS optimizado para lector de código de barras, teclado, visor oscuro y Efectivo vs. QR (Requisitos 2, 3 y 4)

1. **Flujo con lector de códigos de barras y teclado:**
   - Al entrar al POS (y tras completar cada venta), el cursor vuelve automáticamente al campo **`Código SKU exacto`**.
   - El lector escanea el SKU y envía `Enter`: el producto se consulta y se suma de inmediato al carrito limpiando el campo SKU en un solo paso para el siguiente escaneo continuo, sin usar el ratón.
   - Atajos de teclado no intrusivos documentados en etiquetas discretas (`12px`, `#64748B`):
     - `F2`: enfocar lector de **SKU exacto**.
     - `F4`: enfocar campo **Efectivo recibido (Bs.)**.
     - `F8`: abrir/cerrar buscador rápido por nombre.
   - `Enter` dentro de **Efectivo recibido** ejecuta la confirmación del cobro en efectivo si el monto recibido cubre el total cotizado por el servidor y no hay operación en vuelo.
2. **Visor oscuro de alto contraste para Total a cobrar (Propuesta B):**
   - Bloque sólido en **`#263746`** con filete izquierdo `4px` en **`#00A9E8`**, etiqueta superior `TOTAL A COBRAR` (`12px`, `#CBD5E1`) e importe en **`#FFFFFF` a `38px` (`font-weight: 800`, `tabular-nums`)** expresado en bolivianos (`Bs. 0.00`).
   - Recuadro contiguo de **Cambio a devolver** (`24px`, `font-weight: 800`, `tabular-nums`, en `#F0FDF4` / `#15803D` cuando el efectivo recibido es suficiente).
3. **Diferenciación clara entre Efectivo y QR (sin habilitar QR):**
   - Dos botones de método/acción claramente distinguibles por color, borde e iconografía:
     - **Efectivo (Activo):** selector resaltado con borde sólido `2px solid #007EBA` y fondo `#EAF6FC` (`Efectivo`), vinculado al botón principal de acción **`Cobrar en efectivo`** (`#007EBA`, texto `#FFFFFF`, `46px` de alto).
     - **QR (Deshabilitado y diferenciado):** botón separado con fondo `#F8FAFC`, borde punteado `1.5px dashed #94A3B8`, texto `#64748B`, icono QR propio y etiqueta explícita **`QR (Pendiente banco)`** con `disabled` y `aria-disabled="true"`. No dispara ninguna llamada ni permite selección hasta que exista la integración bancaria.
4. **Preservación íntegra de lógica vigente de ventas y cajas:**
   - Conserva sin alteración la persistencia local de ventas pendientes (`pendingSale.ts`), el envío y reintento con la misma `Idempotency-Key`, la cotización autoritativa del servidor (`/api/quotes`) y el manejo de errores `409` / `422`.

### 3.4 Registro rápido de productos estilo Excel (Requisito 5)

Dentro de **Administración → Productos** (`AdminProductsScreen.tsx`, exclusivo para rol `admin`), se incorpora la pestaña/modo **«Registro rápido (estilo Excel)»** junto al listado y edición individual existentes, utilizando **únicamente el endpoint ya existente `POST /api/admin/products`** (sin cambiar backend ni migraciones):

- **Estructura inicial:** al abrir el modo rápido se renderizan **10 filas editables iniciales** (`Fila 1` a `Fila 10`).
- **Ampliación dinámica:** botones **`+ Agregar fila`** y **`+ Agregar 5 filas`**, además de creación automática de una nueva fila al presionar `Enter` o `Tab` en la última celda de la última fila.
- **Navegación por teclado tipo hoja de cálculo:**
  - `Tab` / `Shift + Tab` avanza o retrocede entre celdas.
  - Flechas `↑` / `↓` se desplazan a la misma columna de la fila superior o inferior.
  - Pegado directo desde Excel (`Ctrl + V` separado por tabuladores y saltos de línea) rellenando filas consecutivas y **conservando el SKU exactamente como texto** (ceros a la izquierda, letras, guiones y espacios sin conversión numérica).
- **Columnas de la grilla (mapeadas 1:1 a `AdminProductPayload`):**
  1. `#` (número de fila e indicador visual de estado)
  2. `SKU *` (texto exacto obligatorio)
  3. `Cód. fábrica` (texto opcional)
  4. `Nombre del producto *` (texto obligatorio)
  5. `Categoría` (texto opcional)
  6. `Marca` (texto opcional)
  7. `Costo (Bs.)` (decimal opcional → entero `cost_cents`)
  8. `P. Público (Bs.) *` (decimal obligatorio → entero `retail_cents`)
  9. `P. Mayorista (Bs.) *` (decimal obligatorio → entero `wholesale_cents`)
  10. `Presentaciones *` (`Unid.` marcada por defecto, `Doc.`, `Caja` + campo `U./Caja` habilitado y requerido si `Caja` está activa)
  11. `Activo` (casilla marcada por defecto)
- **Guardado seguro por lote desde el cliente:**
  - Las filas completamente vacías se ignoran.
  - Las filas con datos parciales inválidos se marcan en rojo suave (`#FEF2F2`, borde `#DC2626`) con el motivo exacto antes de enviar.
  - El botón **`Guardar productos completados`** envía secuencialmente cada fila válida a `POST /api/admin/products` (con importes convertidos a centavos enteros exactos mediante `parseBolivianosToCents` y `image_urls: []`, `description: null`).
  - Las filas creadas (`201`) quedan marcadas en verde (`#F0FDF4`, `✓ Guardado`) para no reenviarlas ni duplicarlas; si alguna fila devuelve `422` (por ejemplo, SKU duplicado), permanece editable con el mensaje del servidor en esa fila para corregirla y reintentar únicamente las pendientes.

### 3.5 Optimización para monitores `1366 × 768` y `1920 × 1080` (Requisito 7)

- **En `1366 × 768` (laptops y monitores estándar de mostrador):**
  - Menú lateral de **`232 px`** → área útil horizontal de **`1134 px`**.
  - Regla `@media (max-height: 820px)` y espaciado base compacto: encabezados de página en una franja de `44px–52px`, padding superior/inferior reducido (`14px 18px`), inputs de `36px–38px` y filas de tabla de `36px`.
  - Resultado en POS: barra de escaneo SKU, tabla del carrito (6–7 líneas visibles), visor oscuro de Total (`Bs.`), campo de efectivo recibido, billetes rápidos, cambio y botones Efectivo / QR quedan **completamente visibles sin scroll vertical de página**.
- **En `1920 × 1080` (Full HD):**
  - Contenedor principal `.mj-main` ampliado hasta `max-width: 1560px` (en lugar de `1180px`), aprovechando el ancho extra para mostrar columnas completas de SKU, código de fábrica, precios en `Bs.`, presentaciones, kárdex, grilla Excel de 11 columnas y reportes sin truncamientos ni barras de desplazamiento horizontal innecesarias.

---

## 4. Protocolo de coordinación con Codex antes de tocar código

1. **No sobrescribir trabajo en curso:** Se detectaron actualizaciones recientes de Codex en `backend/resources/js/pos/` (`PosScreen.tsx`, `utils/pendingSale.ts`, `test/pendingSale.test.ts`, `test/sprint04.test.tsx` y fechas comerciales `America/La_Paz` en reportes).
2. **Edición exclusivamente *in-place* sobre `backend/resources/js/pos/`:**
   - **Prohibido** copiar archivos desde `frontend/src/` hacia `backend/resources/js/pos/`, ya que ello sobrescribiría las mejoras de `pendingSale.ts` y `America/La_Paz`.
   - `frontend/` no se modifica bajo ninguna circunstancia.
   - No se modifican controladores PHP, rutas, migraciones, modelos ni `CONTRATO_API.md`.
3. **Secuencia segura al recibir luz verde para integrar:**
   - Verificar timestamps / ventana libre con Codex sobre `backend/resources/js/pos/`.
   - Aplicar tokens y estilos compactos en `backend/resources/js/pos/styles/app.css`.
   - Actualizar `BrandLogo.tsx` (texto provisional `Importadora Cabana`) y `LoginScreen.tsx` (4 elementos aprobados) ajustando únicamente las aserciones de pruebas de UI de login que buscaban textos anteriores.
   - Aplicar ajustes visuales y atajos de lector/teclado en `PosScreen.tsx` **conservando intacta** toda la lógica de `pendingSale.ts`, `Idempotency-Key` y cotización.
   - Incorporar la pestaña **Registro rápido estilo Excel (10+ filas)** en `AdminProductsScreen.tsx` conectada a `createAdminProduct` (`POST /api/admin/products`) con sus pruebas Vitest.
   - Ejecutar `npm.cmd test` y `npm.cmd run build` dentro de `C:\Dev\Mundo-Juguete\backend`.

---

## 5. Registro de integración aplicada

### Fase 01 — Inicio de sesión centrado (Integrado y verificado en `:8085`)
- Reemplazada la marca visible antigua por **Importadora Cabana** en texto tipográfico limpio provisional (`BrandLogo.tsx`), sin iconos inventados ni formas deformadas.
- Integrada la tarjeta única centrada en `LoginScreen.tsx` sobre `#F4F6F9` con borde superior `#00A9E8` y micro-acento `#FFE000`, conteniendo únicamente marca, `Correo electrónico`, `Contraseña` y botón `Ingresar` (`#007EBA`), ocultando los chips de cuentas demo sin alterar usuarios de prueba ni autenticación/CSRF.

### Fase 02 / UI-02 y UI-03 — Panel Principal Plegable y Punto de Venta para 6 Cajeras Simultáneas (Rama `feature/ui-cabana`, verificado en `:8086`)
- **Menú lateral compacto y plegable (`AppShell.tsx`, `232 px` ↔ `64 px`):**
  - Fondo `#263746` con micro-acento superior `#FFE000`, botón de plegado/expansión (`Plegar menú lateral` / `Expandir menú lateral`) que amplía el área útil del carrito en monitores `1366 × 768` sin escribir en `localStorage`/`sessionStorage`.
  - Navegación filtrada según rol (`Operación` para todo el personal; `Administración` exclusivo de `admin`) e indicador permanente de sucursal, caja activa y sesión (`● Caja abierta · Sesión #...`, `Caja cerrada` o `Sin caja activa`).
- **Panel principal (`DashboardScreen.tsx`):**
  - Fondo `#F4F6F9` y tarjetas blancas `#FFFFFF` alimentadas exclusivamente por la API existente: **Usuario en sesión**, **Sucursal asignada**, **Caja y estado de sesión**, **Cajas simultáneas** (`libres · abiertas`), barra de **Accesos rápidos** directos a Ventas (POS), Catálogo de productos, Control de inventario y Cajas y turnos, y monitor visual en vivo de todas las cajas de la sucursal (`Tu turno`, `Ocupada en turno`, `Disponible`), sin textos de sprints ni jerga técnica.
- **Punto de Venta para operación simultánea (`PosScreen.tsx`):**
  - **Identificación inequívoca por terminal:** muestra en la cabecera la cajera activa (`Cajera: ...`) junto a la caja, número de sesión y efectivo esperado en turno.
  - **Escaneo prioritario + búsqueda manual con miniaturas:** campo principal de escaneo SKU con retorno automático de foco, búsqueda automática de coincidencias parciales por código/nombre cuando un código no coincide como SKU exacto, miniaturas reales de producto con zoom centrado por clic tanto en resultados como en el carrito, y recotización automática al volver a la pestaña o refrescar caja.
  - **Operación ágil por teclado:** `F2` (escáner SKU), `F3` (buscar por nombre o código), `F4` (efectivo recibido), `F8` (cargar monto exacto) y `Esc` (cerrar modal o buscador y volver al escáner).
  - **Panel de cobro de alto contraste:** visor `#263746` con `Total a cobrar` grande (`36px`, `Bs.`), botón **Efectivo** activo, botón **`Pago QR (No disponible)`** visible y deshabilitado hasta completar el backend QR, desglose claro de **Efectivo recibido** y **Cambio a entregar**, y recuperación íntegra de ventas pendientes (`Idempotency-Key` + `pendingSale.ts`).

### Fase UI-09 — Diseño de la Interfaz de Cobro QR e Incidencias Administrativas (Rama `feature/ui-cabana`, componentes y pruebas aisladas)
- **Alineación estricta con `INTEGRACION_FRONTEND_QR.md` y `CONTRATO_API.md`:**
  - Clientes API y tipos listos para `POST /api/qr-attempts` (`Idempotency-Key`), `POST /api/qr-attempts/{id}/generate`, `GET /api/qr-attempts/{id}/image` (privada, sin caché pública), `POST /api/qr-attempts/{id}/check`, `POST /api/qr-attempts/{id}/cancel` (`prepared`), `GET /api/register-sessions/{session}/qr-attempts`, y rutas administrativas `GET /api/admin/branches/{branch}/qr-incidents`, `GET /api/admin/qr-incidents/{id}` y `POST /api/admin/qr-incidents/{id}/retry` (`{ reason }`).
- **Bloqueo de seguridad en aplicación normal:**
  - `PosScreen` mantiene `qrCheckoutEnabled = false` por defecto, conservando **`Pago QR (No disponible)`** deshabilitado en operación normal y sin servicios bancarios reales ni ventas ficticias hasta coordinar la integración con `feature/qr-backend`.
- **Ventana centrada de cobro QR (`QrPaymentModal.tsx`):**
  - Visor `#263746` con **Total a cobrar grande e importe bloqueado**, bloqueo completo del carrito mientras exista un intento activo, prohibición absoluta de confirmación manual por la cajera, estado de espera con imagen QR, estado de verificación, confirmación exitosa exclusiva con `sale_id` del servidor, retención segura ante error de comunicación, aviso de QR expirado sin reemisión ciega, banner de recuperación de intento pendiente y alerta crítica de **Pago bancario detectado con incidencia (`review`)** para impedir doble cobro.
- **Vista administrativa de incidencias QR (`AdminQrIncidentsScreen.tsx`):**
  - Tabla paginada de intentos `review` / `unknown` por sucursal, panel de evidencia bancaria (`bank_reported_paid`, `bank_payment_confirmed`, `reference_verified`), bitácora inmutable de eventos y formulario de reintento auditado con motivo obligatorio, además de laboratorio visual aislado disponible únicamente en entorno de pruebas / `?qr_preview=1` local.

---

## 6. Propuesta visual — Fase UI-04: Registro múltiple de productos estilo Excel (Pendiente de aprobación)

> **Estado:** Propuesta visual de diseño únicamente (no implementada todavía hasta recibir aprobación).

### Objetivo de experiencia
Permitir al administrador dar de alta lotes de juguetes nuevos con la velocidad de una hoja de cálculo, sin abrir y cerrar modales uno por uno, reutilizando el endpoint validado `POST /api/admin/products` fila por fila con importes exactos en centavos enteros.

### Estructura propuesta dentro de Administración → Productos
1. **Conmutador de vista superior (pestañas limpias):**
   - `Catálogo registrado` (tabla compacta actual con búsqueda, alertas de precios y edición).
   - `Registro múltiple (tipo Excel)` (nueva cuadrícula editable de alta rápida).
2. **Barra de herramientas de la hoja de captura:**
   - Contador en vivo (`Filas listas para guardar`, `Filas vacías`, `Filas con observaciones`).
   - Botones secundarios: `+ Agregar 5 filas`, `+ Agregar 10 filas`, `Limpiar filas guardadas`.
   - Botón primario `#007EBA`: `Guardar productos válidos`.
3. **Cuadrícula editable compacta (mínimo 10 filas iniciales, optimizada para `1366 × 768` y `1920 × 1080`):**
   - Columnas con navegación por teclado (`Tab`, `Shift+Tab`, `Enter` baja a la siguiente fila, `Flechas` entre celdas y pegado directo `Ctrl+V` de rangos tabulados desde Excel):
     1. `#` (número de fila + indicador de estado: `Vacía`, `Lista`, `Guardando...`, `✓ Guardado`, `⚠ Error`).
     2. `SKU *` (texto íntegro en fuente monoespaciada, respetando ceros a la izquierda y alfanuméricos).
     3. `Cód. fábrica` (opcional).
     4. `Nombre del producto *`.
     5. `Categoría` y `Marca`.
     6. `Costo (Bs.)` (opcional, solo visible para admin).
     7. `Público (Bs.) *` y `Mayorista (Bs.) *` (con alerta preventiva inmediata si `Mayorista > Público` o `< Costo`).
     8. `Presentaciones` (casillas rápidas `Und` activa por defecto, `Doc`, `Caja` + `U/Caja` habilitado solo si `Caja` está marcada).
     9. `URL Imagen` (opcional, con miniatura instantánea de verificación `28 × 28 px`).
4. **Reglas de guardado seguro sin modificar backend:**
   - Las filas completamente vacías se ignoran.
   - Cada fila válida convierte `Bs.` a centavos enteros exactos (`parseBolivianosToCents`) y envía `POST /api/admin/products`.
   - Si 9 filas son válidas y 1 fila devuelve `422` (por ejemplo SKU duplicado), las 9 filas válidas quedan marcadas `✓ Guardado` (bloqueadas para no duplicarse al reintentar) y únicamente la fila con error permanece editable resaltada en rojo suave con el mensaje exacto del servidor para corregirla y volver a pulsar `Guardar`.
   - Recordatorio claro tras guardar: conforme a las reglas del backend, los productos nuevos nacen con stock `Sin configurar` hasta definir su modalidad (`Controlado` o `Ilimitado`) en **Inventario**.
